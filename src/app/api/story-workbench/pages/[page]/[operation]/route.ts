import type { NextRequest } from "next/server";
import { editPage } from "@/lib/story-workbench-server";

export const maxDuration = 300;
export async function POST(req: NextRequest, ctx: { params: Promise<{ page: string; operation: string }> }) {
  const { page, operation } = await ctx.params;
  if (operation !== "rewrite" && operation !== "redraw") return new Response(null, { status: 404 });
  return editPage(req, page, operation);
}
