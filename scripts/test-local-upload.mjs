import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(projectRoot);

try {
  const envText = readFileSync(path.join(projectRoot, ".env.local"), "utf8");
  for (const line of envText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env) || process.env[key] === "") process.env[key] = value;
  }
} catch {
  /* optional */
}

// Smoke-test against a project-local upload dir
process.env.UPLOAD_DIR = path.join(projectRoot, "storage", "uploads");
process.env.UPLOAD_BASE_URL = "http://127.0.0.1:3000/uploads";

const { uploadImage, deleteImage, openUpload, isLocalUploadRef } = await import(
  pathToFileURL(path.join(projectRoot, "src", "lib", "storage.js")).href
);

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const file = new File([png], "pixel.png", { type: "image/png" });
const saved = await uploadImage(file, "dar-alatba/products");

if (!saved?.url || !saved?.public_id) throw new Error("missing url/public_id");
if (!isLocalUploadRef(saved.public_id)) throw new Error("public_id not recognized as local");
if (!saved.url.endsWith(`/${saved.public_id}`)) throw new Error("url/public_id mismatch");
if (!saved.public_id.startsWith("products-")) throw new Error("missing category prefix");

const opened = await openUpload(saved.public_id);
if (!opened.contentType.startsWith("image/")) throw new Error("bad content type");

let blocked = false;
try {
  await openUpload("../secrets.txt");
} catch {
  blocked = true;
}
if (!blocked) throw new Error("path traversal was not blocked");

await deleteImage("https://res.cloudinary.com/demo/image/upload/sample.jpg");
await deleteImage(saved.public_id);

console.log(
  JSON.stringify(
    {
      ok: true,
      public_id: saved.public_id,
      url: saved.url,
      contentType: opened.contentType,
    },
    null,
    2,
  ),
);
