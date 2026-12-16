export { OPTIONS } from "@/lib/route";
import { readBody } from "@/lib/body";
import { updateCoupon } from "@/lib/coupons";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const PUT = handle(async (request, context) => {
  const params = await context.params;
  const { fields } = await readBody(request);
  return ok(await updateCoupon(params.id, fields), "تم تحديث الكوبون");
});
