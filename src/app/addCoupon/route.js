export { OPTIONS } from "@/lib/route";
import { readBody } from "@/lib/body";
import { addCoupon } from "@/lib/coupons";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = handle(async (request) => {
  const { fields } = await readBody(request);
  return ok(await addCoupon(fields), "تمت إضافة الكوبون", 201);
});
