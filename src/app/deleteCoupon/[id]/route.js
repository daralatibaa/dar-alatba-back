export { OPTIONS } from "@/lib/route";
import { deleteCoupon } from "@/lib/coupons";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const DELETE = handle(async (_request, context) => {
  const params = await context.params;
  return ok(await deleteCoupon(params.id), "تم حذف الكوبون");
});
