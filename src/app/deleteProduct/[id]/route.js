export { OPTIONS } from "@/lib/route";
import { removeProduct } from "@/lib/catalogService";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const DELETE = handle(async (_request, context) => {
  const { id } = await context.params;
  return ok(await removeProduct(id), "تم حذف المنتج");
});
