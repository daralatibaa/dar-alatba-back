import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { ApiError } from "./http.js";

/** Incoming request hard cap before server-side recompress. */
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Stored asset target after sharp. */
const STORE_MAX_BYTES = 180 * 1024;
const STORE_MAX_EDGE = 1100;

const SAFE_FILENAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$/i;

function uploadDir() {
  const configured = String(process.env.UPLOAD_DIR || "").trim();
  if (!configured) {
    throw new ApiError("إعدادات رفع الصور غير مكتملة (UPLOAD_DIR)", 500);
  }
  return path.resolve(process.cwd(), configured);
}

function uploadBaseUrl() {
  const configured = String(process.env.UPLOAD_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!configured) {
    throw new ApiError("إعدادات رفع الصور غير مكتملة (UPLOAD_BASE_URL)", 500);
  }
  return configured;
}

function folderPrefix(folder) {
  const segments = String(folder || "uploads")
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  const last = segments[segments.length - 1] || "uploads";
  const cleaned = last.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "uploads";
}

function assertImageFile(file) {
  if (!file || typeof file === "string" || file.size === 0) {
    throw new ApiError("الصورة غير صالحة");
  }
  if (file.type && !file.type.startsWith("image/")) {
    throw new ApiError("الملف يجب أن يكون صورة");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiError("حجم الصورة كبير قبل الضغط. اختَر صورة أصغر.");
  }
}

function looksLikeImageBuffer(buffer) {
  if (!buffer || buffer.length < 12) return false;
  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return true;
  }
  // PNG
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return true;
  }
  // GIF
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    return true;
  }
  return false;
}

/** Re-encode every upload to a small WebP before storage. Falls back to original if sharp fails. */
async function optimizeForStore(file) {
  const input = Buffer.from(await file.arrayBuffer());
  if (!looksLikeImageBuffer(input)) {
    throw new ApiError("الملف ليس صورة صالحة");
  }

  const originalType = file.type && file.type.startsWith("image/") ? file.type : "image/jpeg";
  const originalExt = originalType.includes("webp")
    ? "webp"
    : originalType.includes("png")
      ? "png"
      : "jpg";

  try {
    const sharp = (await import("sharp")).default;
    let quality = 58;
    let edge = STORE_MAX_EDGE;
    let output = null;

    for (let attempt = 0; attempt < 8; attempt += 1) {
      output = await sharp(input, { failOn: "none" })
        .rotate()
        .resize({
          width: edge,
          height: edge,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality, effort: 4, smartSubsample: true })
        .toBuffer();
      if (output.length <= STORE_MAX_BYTES) break;
      if (quality > 38) {
        quality -= 5;
        continue;
      }
      edge = Math.max(640, Math.round(edge * 0.82));
      quality = 48;
    }

    if (output?.length && output.length <= STORE_MAX_BYTES * 1.35) {
      return {
        buffer: output,
        contentType: "image/webp",
        ext: "webp",
      };
    }
  } catch (error) {
    console.error("sharp optimize failed, using client-compressed file", error);
  }

  if (!input.length) throw new ApiError("تعذر ضغط الصورة على السيرفر");
  if (input.length > MAX_UPLOAD_BYTES) {
    throw new ApiError("الصورة ما زالت كبيرة بعد الضغط. استخدم صورة أبسط.");
  }

  return {
    buffer: input,
    contentType: originalType,
    ext: originalExt,
  };
}

function contentTypeForExt(ext) {
  const normalized = String(ext || "").toLowerCase();
  if (normalized === "webp") return "image/webp";
  if (normalized === "png") return "image/png";
  if (normalized === "jpg" || normalized === "jpeg") return "image/jpeg";
  if (normalized === "gif") return "image/gif";
  return "application/octet-stream";
}

/** Resolve a safe absolute path under UPLOAD_DIR; throws if invalid. */
export function resolveUploadPath(filename) {
  const name = String(filename || "").trim();
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new ApiError("اسم الملف غير صالح", 400);
  }
  if (!SAFE_FILENAME_RE.test(name)) {
    throw new ApiError("اسم الملف غير صالح", 400);
  }

  const root = uploadDir();
  const resolved = path.resolve(root, name);
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new ApiError("مسار غير مسموح", 400);
  }
  return resolved;
}

export function isLocalUploadRef(value) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  if (SAFE_FILENAME_RE.test(raw)) return true;

  try {
    const base = uploadBaseUrl();
    if (raw === base || raw.startsWith(`${base}/`)) {
      const filename = raw.slice(base.length).replace(/^\/+/, "");
      return SAFE_FILENAME_RE.test(filename);
    }
  } catch {
    /* env may be missing during read-only paths */
  }

  return false;
}

function filenameFromRef(value) {
  const raw = String(value || "").trim();
  if (SAFE_FILENAME_RE.test(raw)) return raw;
  try {
    const base = uploadBaseUrl();
    if (raw.startsWith(`${base}/`)) {
      return raw.slice(base.length).replace(/^\/+/, "");
    }
  } catch {
    /* ignore */
  }
  try {
    const url = new URL(raw);
    const part = url.pathname.split("/").filter(Boolean).pop() || "";
    if (SAFE_FILENAME_RE.test(part)) return part;
  } catch {
    /* ignore */
  }
  return "";
}

/** Upload image to persistent local filesystem under UPLOAD_DIR. */
export async function uploadImage(file, folder = "dar-alatba") {
  assertImageFile(file);
  const optimized = await optimizeForStore(file);
  if (!looksLikeImageBuffer(optimized.buffer)) {
    throw new ApiError("الملف ليس صورة صالحة");
  }

  const prefix = folderPrefix(folder);
  const publicId = `${prefix}-${randomUUID()}.${optimized.ext}`;
  const absolutePath = resolveUploadPath(publicId);
  const dir = uploadDir();

  try {
    await mkdir(dir, { recursive: true });
    await writeFile(absolutePath, optimized.buffer, { flag: "wx" });
  } catch (error) {
    const detail = String(error?.message || error || "").trim();
    throw new ApiError(detail ? `فشل رفع الصورة: ${detail}` : "فشل رفع الصورة", 502);
  }

  return {
    url: `${uploadBaseUrl()}/${publicId}`,
    public_id: publicId,
  };
}

/** Delete a local upload only. External Cloudinary/Blob refs are left untouched. */
export async function deleteImage(publicId) {
  if (!publicId) return;
  if (!isLocalUploadRef(publicId)) return;

  const filename = filenameFromRef(publicId);
  if (!filename) return;

  try {
    const absolutePath = resolveUploadPath(filename);
    await unlink(absolutePath);
  } catch (error) {
    if (error?.code !== "ENOENT" && error?.name !== "ApiError") {
      console.error("Image delete failed", error);
    }
  }
}

/** Open a stored local image for the public GET route. */
export async function openUpload(filename) {
  const absolutePath = resolveUploadPath(filename);
  try {
    await access(absolutePath);
  } catch {
    throw new ApiError("الصورة غير موجودة", 404);
  }

  const ext = path.extname(absolutePath).slice(1);
  const stream = createReadStream(absolutePath);
  const webStream = Readable.toWeb(stream);

  return {
    stream: webStream,
    contentType: contentTypeForExt(ext),
  };
}
