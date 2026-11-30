export { OPTIONS } from "@/lib/route";
import { readBody } from "@/lib/body";
import { updateCategory } from "@/lib/catalogService";
import { ok } from "@/lib/http";
import { handle } from "@/lib/route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const PUT = handle(async (request, context) => {
  const { id } = await context.params;
  const { fields, files } = await readBody(request);
  return ok(await updateCategory(id, fields, files), "تم تعديل القسم");
});
