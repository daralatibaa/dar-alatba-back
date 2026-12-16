export { OPTIONS } from "@/lib/route";
import { readBody } from "@/lib/body";
import { quoteCoupon } from "@/lib/coupons";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const POST = handle(async (request) => {
  const { fields } = await readBody(request);
  let lines = fields.items || fields.lines || fields.bag || [];
  if (typeof lines === "string") {
    try {
      lines = JSON.parse(lines);
    } catch {
      lines = [];
    }
  }
  return ok(
    await quoteCoupon({
      token: fields.token || fields.sessionToken,
      code: fields.code || fields.couponCode || fields.coupon,
      lines,
    }),
  );
});
