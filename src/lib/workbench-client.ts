import type { GenerateResponse, StoryPage } from "@/types";
import { getSupabaseBrowserClient } from "./supabase/client";
import { preparePrivateImage, imageUrlToDataUrl, isTemporaryStoryAssetUrl } from "./client-images";
import { createPublicStoryInput } from "./family-story-characters";
import { canSaveRecord } from "./sync/account-ownership";
import { pollIllustrationPage, requestIllustrationPage } from "./illustration-client-request";

export type PageCopy = Pick<StoryPage, "zhText" | "enText">;
export type PageChange = { kind: "text"; text: PageCopy; restoreOutdated?: boolean } | { kind: "image"; candidateId: string }
  | { kind: "undoImage" } | { kind: "keep" };
export type Candidate = { candidateId: string; revision: number; sessionId: string; page: number };

export const candidateKey = (id: string, n: number) => "candidate." + id + "." + n;

export function localSetting(key: string, value?: string | null) {
  try {
    const name = "storybloom.workbench." + key;
    if (value === null) localStorage.removeItem(name);
    else if (value !== undefined) localStorage.setItem(name, value);
    return localStorage.getItem(name);
  } catch { return null; }
}

export class WorkbenchError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function editRequest<T>(route: string, data: object, method = "POST"): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const session = await getSupabaseBrowserClient().auth.getSession();
    if (session.data.session) headers.Authorization = "Bearer " + session.data.session.access_token;
  }
  const response = await fetch("/api/story-workbench/" + route, {
    method, headers, body: method === "GET" ? undefined : JSON.stringify(data), cache: "no-store",
    signal: AbortSignal.timeout(method === "PATCH" || method === "GET" ? 20_000 : 270_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new WorkbenchError(result?.error || "操作未完成，请检查网络。", response.status);
  return result;
}

export async function openWorkbench(book: GenerateResponse) {
  if (!canSaveRecord("story", book.storyId)) throw new Error("请切换到保存这本绘本的账号。");
  const key = "session." + book.storyId;
  const { sessionId } = await editRequest<{ sessionId: string }>("session", {
    sessionId: localSetting(key) || undefined,
    book: {
      storyId: book.storyId, coverTitle: book.coverTitle, input: createPublicStoryInput(book.input),
      pages: book.pages.map(p => ({
        page: p.page, zhText: p.zhText, enText: p.enText, wardrobe: p.wardrobe,
        castIds: p.castIds, editRevision: p.editRevision, illustrationOutdated: p.illustrationOutdated,
        hasImage: p.imageStatus === "complete" && !!p.imageUrl,
      })),
    },
  });
  localSetting(key, sessionId);
  return sessionId;
}

export async function uploadReference(file: File) {
  const body = new FormData();
  body.set("image", await preparePrivateImage(file), "character.webp");
  const response = await fetch("/api/character-recognition", { method: "POST", body });
  const result = await response.json();
  if (!response.ok || !result.referenceToken) throw new Error(result.error || "无法识别照片。");
  return result.referenceToken as string;
}

export async function getCandidateImage(candidate: Candidate, resume: boolean, isActive: () => boolean) {
  const input = {
    storyId: candidate.candidateId, isActive, onPending: () => undefined,
    page: { page: candidate.page, zhText: "", enText: "", illustrationPrompt: "" },
  };
  const result = resume ? await pollIllustrationPage({ ...input, previousRequestCount: 0 })
    : await requestIllustrationPage(input);
  if (result.page.imageStatus !== "complete" || !result.page.imageUrl)
    throw new Error(result.page.imageError || "本页重画未完成，已保留原稿。");
  const image = new Image();
  image.src = result.page.imageUrl;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("新版插图无法显示，已保留原稿。");
  return result.page.imageUrl;
}

export async function applyPageChange(
  sessionId: string, before: StoryPage, change: PageChange,
): Promise<StoryPage> {
  const oldImage = change.kind === "image" && before.imageStatus === "complete" && before.imageUrl
    ? isTemporaryStoryAssetUrl(before.imageUrl) ? await imageUrlToDataUrl(before.imageUrl) : before.imageUrl
    : undefined;
  if (change.kind === "image" && before.imageStatus === "complete" && !oldImage)
    throw new Error("原图暂时无法保存，请联网后再试。");
  const path = "pages/" + before.page;
  const changeId = crypto.randomUUID();
  const { page } = await editRequest<{ page: StoryPage }>(path, {
    sessionId, changeId, revision: before.editRevision ?? 0, ...change,
  }, "PATCH").catch(async error => {
    if (error instanceof WorkbenchError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
    const query = new URLSearchParams({ sessionId, changeId });
    return editRequest<{ page: StoryPage }>(path + "?" + query, {}, "GET").catch(() => {
      throw new Error("暂时无法确认这次修改是否已保存，请检查网络后重新打开绘本。");
    });
  });
  if (change.kind === "image") {
    return {
      ...page, previousText: before.previousText,
      previousImage: oldImage ? {
        imageUrl: oldImage, imageProvider: before.imageProvider, imageQuality: before.imageQuality,
        illustrationOutdated: before.illustrationOutdated,
      } : undefined,
    };
  }
  if (change.kind === "undoImage") return {
    ...page, ...before.previousImage,
    illustrationOutdated: Boolean(before.previousImage?.illustrationOutdated),
    previousText: before.previousText, previousImage: undefined,
  };
  return {
    ...before, ...page, imageUrl: page.imageStatus === "complete" && before.imageStatus !== "complete" ? page.imageUrl : before.imageUrl,
    previousImage: before.previousImage,
    previousText: change.kind === "text"
      ? { zhText: before.zhText, enText: before.enText, illustrationOutdated: Boolean(before.illustrationOutdated) }
      : before.previousText,
  };
}
