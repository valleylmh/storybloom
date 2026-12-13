import type { NextRequest } from "next/server";
import { editPage, readAppliedChange } from "@/lib/story-workbench-server";

export async function GET(req: NextRequest, ctx: { params: Promise<{ page: string }> }) {
  return readAppliedChange(req, (await ctx.params).page);
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ page: string }> }) {
  return editPage(req, (await ctx.params).page, "apply");
}
