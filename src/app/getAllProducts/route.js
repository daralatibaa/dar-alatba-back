export { OPTIONS } from "@/lib/route";
import { listProducts } from "@/lib/catalogService";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const runtime = "nodejs";

export const GET = handle(async (request) => {
  const categoryId = new URL(request.url).searchParams.get("categoryId");
  // Avoid CDN caching product lists — admin create/edit must show up immediately.
  // Warm-instance memory cache in catalogService still cuts Mongo CPU.
  return ok(await listProducts(categoryId), "تم جلب المنتجات", 200, {
    "Cache-Control": "private, no-store",
  });
});
