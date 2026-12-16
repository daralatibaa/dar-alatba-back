export { OPTIONS } from "@/lib/route";
import { listCoupons } from "@/lib/coupons";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = handle(async () => ok(await listCoupons()));
