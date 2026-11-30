export { OPTIONS } from "@/lib/route";
import { removeColor } from "@/lib/catalogService";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const DELETE = handle(async (_request, context) => {
  const { id } = await context.params;
  return ok(await removeColor(id), "تم حذف اللون");
});
