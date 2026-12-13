import "server-only";
import type { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/email/supabase-admin";
import { requireAuthenticatedUser } from "@/lib/supabase/server-auth";
import { normalizeFamilyCharacterAppearance } from "@/lib/family-character-identity";
import { dedupeFamilyCharacters, getFamilyCharacterIdentityKey } from "@/lib/family-character-dedupe";
import { GenerationProviderError } from "@/lib/generation-error";
import type { FamilyCharacterInput } from "@/types";

type FamilyCharacterRow = {
  id: string;
  display_name: string;
  relationship: string;
  description: string | null;
  canonical_photo_path: string | null;
  source_photo_path: string | null;
  cartoonize: boolean;
};

export async function getSelectedFamilyCharacters(
  req: NextRequest,
  familyCharacterIds: string[] | undefined,
  protagonistFamilyCharacterId?: string,
): Promise<FamilyCharacterInput[]> {
  const uniqueIds = [...new Set(familyCharacterIds ?? [])];
  if (uniqueIds.length === 0) {
    return [];
  }

  const user = await requireAuthenticatedUser(req);
  let query = getSupabaseAdmin()
    .from("family_characters")
    .select(
      "id, display_name, relationship, description, canonical_photo_path, source_photo_path, cartoonize"
    )
    .eq("user_id", user.id);
  // With a confirmed family protagonist, other saved relatives are available when the story needs them.
  if (!protagonistFamilyCharacterId) query = query.in("id", uniqueIds);
  const { data, error } = await query.order("sort_order");

  if (error) {
    throw new GenerationProviderError(
      "storage_unavailable",
      "Unable to load family characters.",
    );
  }

  const rows = (data ?? []) as FamilyCharacterRow[];
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  if (uniqueIds.some((id) => !rowsById.has(id))) {
    throw new Error("部分家庭角色不可用，请刷新页面后重新选择。");
  }

  const orderedIds = protagonistFamilyCharacterId
    ? [protagonistFamilyCharacterId, ...uniqueIds.filter((id) => id !== protagonistFamilyCharacterId)]
    : uniqueIds;

  const selectedRows = orderedIds.map((id) => rowsById.get(id)!);
  const selectedIdentities = new Set(selectedRows.map(getFamilyCharacterIdentityKey));
  const availableRelatives = protagonistFamilyCharacterId
    ? dedupeFamilyCharacters(rows.filter((row) => !selectedIdentities.has(getFamilyCharacterIdentityKey(row))))
    : [];

  return [...selectedRows, ...availableRelatives].map((row) => {
    const referenceAssetPath = row.cartoonize
      ? row.canonical_photo_path || row.source_photo_path
      : row.source_photo_path || row.canonical_photo_path;
    return {
      id: row.id,
      name: row.display_name,
      relation: row.relationship,
      appearance: normalizeFamilyCharacterAppearance({
        name: row.display_name,
        relation: row.relationship,
        appearance: row.description?.trim() || `${row.relationship} ${row.display_name}`,
      }),
      referenceAssetPath: referenceAssetPath || undefined,
      sourceReferenceAssetPath: row.source_photo_path || undefined,
      canonicalReferenceAssetPath:
        row.cartoonize && row.canonical_photo_path
          ? row.canonical_photo_path
          : undefined,
      isProtagonist: row.id === protagonistFamilyCharacterId,
    };
  });
}

