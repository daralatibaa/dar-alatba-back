/**
 * Safe Vercel Blob → local storage migration / recovery.
 *
 * Usage:
 *   node scripts/migrate-blob-images.mjs --dry-run
 *   node scripts/migrate-blob-images.mjs --apply
 *   node scripts/migrate-blob-images.mjs --apply --resume
 *   node scripts/migrate-blob-images.mjs --dry-run --limit 20
 *   node scripts/migrate-blob-images.mjs --diagnose-env
 *
 * Env (from .env.local, .env, or process — same loader Hosting.com can use):
 *   MONGO_URL, UPLOAD_DIR, UPLOAD_BASE_URL
 *   STOREFRONT_BASE_URLS (optional, comma-separated) for /_next/image fallback
 *   BLOB_READ_WRITE_TOKEN (optional) authenticated download attempt
 *
 * Stops immediately when Vercel responds with a store usage/blocked limit.
 * Never deletes remote Blob files or database documents.
 * Unsuccessful refs stay unchanged. DB updates only after verified local save.
 */

import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const stateDir = path.join(projectRoot, "scripts", "migration-state");
const STATE_FILE = path.join(stateDir, "blob-migrate-state.json");
const MAP_FILE = path.join(stateDir, "blob-url-map.json");
const REPORT_FILE = path.join(stateDir, "blob-migrate-report.json");

const MAX_DOWNLOAD_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 45_000;
const NEXT_IMAGE_WIDTHS = [3840, 2048, 1920, 1080, 750, 640];

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run") || !args.has("--apply");
const APPLY = args.has("--apply");
const RESUME = args.has("--resume");
const DIAGNOSE_ENV = args.has("--diagnose-env");
const limitArg = process.argv.find((a) => a.startsWith("--limit="));
const LIMIT = limitArg ? Number(limitArg.split("=")[1]) : Number(process.argv[process.argv.indexOf("--limit") + 1]) || 0;

class UsageLimitError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "UsageLimitError";
    this.details = details;
  }
}

function isUsageLimitBody(text) {
  const body = String(text || "").toLowerCase();
  return (
    body.includes("store is blocked") ||
    body.includes("usage limit") ||
    body.includes("hobby") && body.includes("limit") ||
    body.includes("simple operations") ||
    body.includes("exceeded") && body.includes("blob")
  );
}

function loadEnvFiles() {
  const loaded = [];
  for (const name of [".env.local", ".env"]) {
    const file = path.join(projectRoot, name);
    try {
      const text = readFileSync(file, "utf8");
      let count = 0;
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim();
        if (!(key in process.env) || process.env[key] === "") {
          process.env[key] = value;
          count += 1;
        }
      }
      loaded.push({ file: name, keysApplied: count });
    } catch {
      loaded.push({ file: name, keysApplied: 0, missing: true });
    }
  }
  return loaded;
}

const envLoadReport = loadEnvFiles();
process.chdir(projectRoot);

function diagnoseEnv() {
  const rawDir = String(process.env.UPLOAD_DIR || "").trim();
  const rawBase = String(process.env.UPLOAD_BASE_URL || "").trim();
  const resolvedDir = rawDir ? path.resolve(process.cwd(), rawDir) : null;
  return {
    cwd: process.cwd(),
    envFiles: envLoadReport,
    MONGO_URL: Boolean(String(process.env.MONGO_URL || "").trim()),
    BLOB_READ_WRITE_TOKEN: Boolean(String(process.env.BLOB_READ_WRITE_TOKEN || "").trim()),
    UPLOAD_DIR_raw: rawDir || null,
    UPLOAD_DIR_resolved: resolvedDir,
    UPLOAD_DIR_outside_project: resolvedDir
      ? !resolvedDir.startsWith(path.resolve(projectRoot) + path.sep) &&
        resolvedDir !== path.resolve(projectRoot)
      : false,
    UPLOAD_BASE_URL: rawBase || null,
    note:
      "Hosting.com: set the same vars in the Enhance app environment (or .env.local next to the app). UPLOAD_DIR=../../storage/uploads resolves relative to process.cwd() (deploy root).",
  };
}

function isBlobUrl(value) {
  return /blob\.vercel-storage\.com/i.test(String(value || ""));
}

function canonicalizeUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    url.hash = "";
    // keep query for blob signed URLs if any; strip only next/image noise later
    return url.toString();
  } catch {
    return raw;
  }
}

function looksLikeImageBuffer(buffer) {
  if (!buffer || buffer.length < 12) return false;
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
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return true;
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return true;
  }
  return false;
}

function detectExt(buffer, contentType = "") {
  const type = String(contentType || "").toLowerCase();
  if (type.includes("webp") || (buffer[8] === 0x57 && buffer[9] === 0x45)) return "webp";
  if (type.includes("png") || buffer[0] === 0x89) return "png";
  if (type.includes("gif") || buffer[0] === 0x47) return "gif";
  if (type.includes("jpeg") || type.includes("jpg") || buffer[0] === 0xff) return "jpg";
  return "jpg";
}

function folderPrefix(folder) {
  const last =
    String(folder || "migrated")
      .replace(/\\/g, "/")
      .split("/")
      .filter(Boolean)
      .pop() || "migrated";
  return last.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "migrated";
}

function uploadDir() {
  const configured = String(process.env.UPLOAD_DIR || "").trim();
  if (!configured) throw new Error("UPLOAD_DIR is required");
  return path.resolve(process.cwd(), configured);
}

function uploadBaseUrl() {
  const configured = String(process.env.UPLOAD_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!configured) throw new Error("UPLOAD_BASE_URL is required");
  return configured;
}

function storefrontBases() {
  const fromEnv = String(process.env.STOREFRONT_BASE_URLS || process.env.STOREFRONT_BASE_URL || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const defaults = [
    "https://www.daralatba.com",
    "https://daralatba.com",
    "https://dar-alatba.vercel.app",
  ];
  return [...new Set([...fromEnv, ...defaults])];
}

async function loadJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function saveJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

async function fetchBuffer(url, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        Accept: "image/*,*/*",
        "User-Agent": "dar-alatba-blob-migrate/1.0",
        ...extraHeaders,
      },
    });
    const contentType = response.headers.get("content-type") || "";
    const ab = await response.arrayBuffer();
    const buffer = Buffer.from(ab);
    const bodyText = buffer.length <= 2048 ? buffer.toString("utf8") : "";

    if (isUsageLimitBody(bodyText)) {
      throw new UsageLimitError("Vercel Blob store is blocked / usage limit reached", {
        url,
        status: response.status,
        body: bodyText.trim(),
      });
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `HTTP ${response.status}${bodyText ? `: ${bodyText.trim().slice(0, 180)}` : ""}`,
        body: bodyText.trim().slice(0, 180),
      };
    }
    const lengthHeader = Number(response.headers.get("content-length") || 0);
    if (lengthHeader > MAX_DOWNLOAD_BYTES) {
      return { ok: false, status: response.status, error: "content-length too large" };
    }
    if (buffer.length > MAX_DOWNLOAD_BYTES) {
      return { ok: false, status: response.status, error: "body too large" };
    }
    if (!looksLikeImageBuffer(buffer)) {
      return { ok: false, status: response.status, error: "not a valid image buffer", contentType, body: bodyText.trim().slice(0, 180) };
    }
    return { ok: true, status: response.status, buffer, contentType, sourceUrl: url };
  } catch (error) {
    if (error instanceof UsageLimitError) throw error;
    return { ok: false, status: 0, error: String(error?.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

async function recoverImageBytes(blobUrl) {
  const attempts = [];
  const direct = await fetchBuffer(blobUrl);
  attempts.push({ kind: "direct", url: blobUrl, ok: direct.ok, status: direct.status, error: direct.error });
  if (direct.ok) return { ...direct, attempts };

  const blobToken = String(process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (blobToken) {
    const authed = await fetchBuffer(blobUrl, { Authorization: `Bearer ${blobToken}` });
    attempts.push({
      kind: "blob-token",
      url: blobUrl,
      ok: authed.ok,
      status: authed.status,
      error: authed.error,
    });
    if (authed.ok) return { ...authed, attempts };
  }

  for (const base of storefrontBases()) {
    for (const width of NEXT_IMAGE_WIDTHS) {
      const optimized = `${base}/_next/image?url=${encodeURIComponent(blobUrl)}&w=${width}&q=75`;
      const result = await fetchBuffer(optimized);
      attempts.push({
        kind: "next-image",
        url: optimized,
        ok: result.ok,
        status: result.status,
        error: result.error,
      });
      if (result.ok) return { ...result, attempts };
    }
  }

  return { ok: false, error: "all download attempts failed", attempts };
}

function pushRef(refsByUrl, url, ref) {
  const key = canonicalizeUrl(url);
  if (!key || !isBlobUrl(key)) return;
  if (!refsByUrl.has(key)) refsByUrl.set(key, []);
  refsByUrl.get(key).push(ref);
}

async function scanDatabase(db) {
  const refsByUrl = new Map();

  const products = await db.collection("products").find({}, { projection: { images: 1, nameAr: 1 } }).toArray();
  for (const doc of products) {
    const images = Array.isArray(doc.images) ? doc.images : [];
    images.forEach((image, index) => {
      const url = image?.url || image?.public_id;
      pushRef(refsByUrl, url, {
        collection: "products",
        id: String(doc._id),
        field: "images",
        index,
        shape: "imageSchema",
        label: doc.nameAr || "",
        oldUrl: image?.url || "",
        oldPublicId: image?.public_id || "",
        prefix: "products",
      });
    });
  }

  const categories = await db
    .collection("categories")
    .find({}, { projection: { image: 1, sizeChart: 1, nameAr: 1 } })
    .toArray();
  for (const doc of categories) {
    for (const field of ["image", "sizeChart"]) {
      const image = doc[field];
      if (!image) continue;
      const url = image?.url || image?.public_id;
      pushRef(refsByUrl, url, {
        collection: "categories",
        id: String(doc._id),
        field,
        index: null,
        shape: "imageSchema",
        label: doc.nameAr || "",
        oldUrl: image?.url || "",
        oldPublicId: image?.public_id || "",
        prefix: field === "sizeChart" ? "size-charts" : "categories",
      });
    }
  }

  const orders = await db
    .collection("orders")
    .find({}, { projection: { transferImage: 1, items: 1, customerName: 1 } })
    .toArray();
  for (const doc of orders) {
    const transfer = doc.transferImage;
    if (transfer) {
      const url = transfer?.url || transfer?.public_id;
      pushRef(refsByUrl, url, {
        collection: "orders",
        id: String(doc._id),
        field: "transferImage",
        index: null,
        shape: "imageSchema",
        label: doc.customerName || "",
        oldUrl: transfer?.url || "",
        oldPublicId: transfer?.public_id || "",
        prefix: "orders",
      });
    }
    const items = Array.isArray(doc.items) ? doc.items : [];
    items.forEach((item, index) => {
      pushRef(refsByUrl, item?.image, {
        collection: "orders",
        id: String(doc._id),
        field: "items.image",
        index,
        shape: "string",
        label: item?.name || "",
        oldUrl: item?.image || "",
        oldPublicId: "",
        prefix: "products",
      });
    });
  }

  const customers = await db
    .collection("customers")
    .find({}, { projection: { cart: 1, email: 1 } })
    .toArray();
  for (const doc of customers) {
    const cart = Array.isArray(doc.cart) ? doc.cart : [];
    cart.forEach((item, index) => {
      pushRef(refsByUrl, item?.image, {
        collection: "customers",
        id: String(doc._id),
        field: "cart.image",
        index,
        shape: "string",
        label: item?.name || doc.email || "",
        oldUrl: item?.image || "",
        oldPublicId: "",
        prefix: "products",
      });
    });
  }

  // Announcements / store settings have no image assets in the current schema.
  return refsByUrl;
}

async function writeLocalFile(buffer, contentType, prefix) {
  const ext = detectExt(buffer, contentType);
  const publicId = `${folderPrefix(prefix)}-${randomUUID()}.${ext}`;
  const dir = uploadDir();
  const absolutePath = path.resolve(dir, publicId);
  const rootWithSep = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
  if (!absolutePath.startsWith(rootWithSep) && absolutePath !== dir) {
    throw new Error("refusing to write outside UPLOAD_DIR");
  }
  await mkdir(dir, { recursive: true });
  await writeFile(absolutePath, buffer, { flag: "wx" });
  return {
    url: `${uploadBaseUrl()}/${publicId}`,
    public_id: publicId,
    absolutePath,
  };
}

async function fileExists(absolutePath) {
  try {
    await access(absolutePath);
    return true;
  } catch {
    return false;
  }
}

async function applyDbUpdates(db, refs, mapping) {
  const results = [];
  for (const ref of refs) {
    const mapped = mapping[canonicalizeUrl(ref.oldUrl)] || mapping[canonicalizeUrl(ref.oldPublicId)];
    if (!mapped?.url || !mapped?.public_id) {
      results.push({ ...ref, updated: false, reason: "no mapping" });
      continue;
    }

    try {
      if (ref.collection === "products" && ref.field === "images") {
        const res = await db.collection("products").updateOne(
          {
            _id: new mongoose.Types.ObjectId(ref.id),
            "images.url": ref.oldUrl || mapped.oldUrl,
          },
          {
            $set: {
              "images.$.url": mapped.url,
              "images.$.public_id": mapped.public_id,
            },
          },
        );
        // Fallback match by public_id when url field empty/mismatched
        if (!res.matchedCount && ref.oldPublicId) {
          await db.collection("products").updateOne(
            {
              _id: new mongoose.Types.ObjectId(ref.id),
              "images.public_id": ref.oldPublicId,
            },
            {
              $set: {
                "images.$.url": mapped.url,
                "images.$.public_id": mapped.public_id,
              },
            },
          );
        }
        results.push({ collection: ref.collection, id: ref.id, field: ref.field, index: ref.index, updated: true });
        continue;
      }

      if (ref.collection === "categories" && (ref.field === "image" || ref.field === "sizeChart")) {
        const filter = { _id: new mongoose.Types.ObjectId(ref.id) };
        if (ref.oldUrl) filter[`${ref.field}.url`] = ref.oldUrl;
        else if (ref.oldPublicId) filter[`${ref.field}.public_id`] = ref.oldPublicId;
        const res = await db.collection("categories").updateOne(filter, {
          $set: {
            [`${ref.field}.url`]: mapped.url,
            [`${ref.field}.public_id`]: mapped.public_id,
          },
        });
        results.push({
          collection: ref.collection,
          id: ref.id,
          field: ref.field,
          updated: res.matchedCount > 0,
          reason: res.matchedCount ? undefined : "url no longer present",
        });
        continue;
      }

      if (ref.collection === "orders" && ref.field === "transferImage") {
        const filter = { _id: new mongoose.Types.ObjectId(ref.id) };
        if (ref.oldUrl) filter["transferImage.url"] = ref.oldUrl;
        else if (ref.oldPublicId) filter["transferImage.public_id"] = ref.oldPublicId;
        const res = await db.collection("orders").updateOne(filter, {
          $set: {
            "transferImage.url": mapped.url,
            "transferImage.public_id": mapped.public_id,
          },
        });
        results.push({
          collection: ref.collection,
          id: ref.id,
          field: ref.field,
          updated: res.matchedCount > 0,
          reason: res.matchedCount ? undefined : "url no longer present",
        });
        continue;
      }

      if (ref.collection === "orders" && ref.field === "items.image" && ref.index != null) {
        const doc = await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(ref.id) });
        if (!doc?.items?.[ref.index]) {
          results.push({ ...ref, updated: false, reason: "item missing" });
          continue;
        }
        if (doc.items[ref.index].image !== ref.oldUrl) {
          // index may have shifted; rewrite any matching blob URLs in items
          let changed = false;
          for (const item of doc.items) {
            if (item?.image && canonicalizeUrl(item.image) === canonicalizeUrl(ref.oldUrl)) {
              item.image = mapped.url;
              changed = true;
            }
          }
          if (changed) {
            await db.collection("orders").updateOne(
              { _id: doc._id },
              { $set: { items: doc.items } },
            );
            results.push({ collection: ref.collection, id: ref.id, field: ref.field, updated: true });
          } else {
            results.push({ ...ref, updated: false, reason: "url no longer present" });
          }
          continue;
        }
        await db.collection("orders").updateOne(
          { _id: new mongoose.Types.ObjectId(ref.id) },
          { $set: { [`items.${ref.index}.image`]: mapped.url } },
        );
        results.push({ collection: ref.collection, id: ref.id, field: ref.field, index: ref.index, updated: true });
        continue;
      }

      if (ref.collection === "customers" && ref.field === "cart.image" && ref.index != null) {
        const doc = await db.collection("customers").findOne({ _id: new mongoose.Types.ObjectId(ref.id) });
        if (!doc?.cart) {
          results.push({ ...ref, updated: false, reason: "cart missing" });
          continue;
        }
        let changed = false;
        for (const item of doc.cart) {
          if (item?.image && canonicalizeUrl(item.image) === canonicalizeUrl(ref.oldUrl)) {
            item.image = mapped.url;
            changed = true;
          }
        }
        if (changed) {
          await db.collection("customers").updateOne({ _id: doc._id }, { $set: { cart: doc.cart } });
          results.push({ collection: ref.collection, id: ref.id, field: ref.field, updated: true });
        } else {
          results.push({ ...ref, updated: false, reason: "url no longer present" });
        }
        continue;
      }

      results.push({ ...ref, updated: false, reason: "unsupported field" });
    } catch (error) {
      results.push({ ...ref, updated: false, reason: String(error?.message || error) });
    }
  }
  return results;
}

async function verifyLocalMapping(mapping) {
  if (!mapping?.public_id || !mapping?.url) {
    return { ok: false, reason: "missing mapping fields" };
  }
  const absolutePath = path.resolve(uploadDir(), mapping.public_id);
  const root = uploadDir();
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!absolutePath.startsWith(rootWithSep) && absolutePath !== root) {
    return { ok: false, reason: "path outside UPLOAD_DIR" };
  }
  if (!(await fileExists(absolutePath))) {
    return { ok: false, reason: "file missing on disk" };
  }
  const buffer = await readFile(absolutePath);
  if (!looksLikeImageBuffer(buffer)) {
    return { ok: false, reason: "local file is not a valid image" };
  }
  if (mapping.hash) {
    const hash = createHash("sha256").update(buffer).digest("hex");
    if (hash !== mapping.hash) {
      return { ok: false, reason: "local hash mismatch" };
    }
  }
  return { ok: true, absolutePath, bytes: buffer.length };
}

async function main() {
  if (DIAGNOSE_ENV) {
    console.log(JSON.stringify(diagnoseEnv(), null, 2));
    return;
  }

  const mode = APPLY ? "apply" : "dry-run";
  console.log(`Mode: ${mode}${RESUME ? " (resume)" : ""}`);
  console.log("Env diagnosis:", JSON.stringify(diagnoseEnv(), null, 2));

  if (!process.env.MONGO_URL) throw new Error("MONGO_URL is required");
  // Resolve storage settings early (dry-run needs base URL for map preview)
  uploadDir();
  uploadBaseUrl();

  await mkdir(stateDir, { recursive: true });

  const previousState = RESUME
    ? await loadJson(STATE_FILE, { recovered: {}, failed: {}, hashIndex: {} })
    : { recovered: {}, failed: {}, hashIndex: {} };
  const urlMap = RESUME ? await loadJson(MAP_FILE, {}) : {};

  await mongoose.connect(process.env.MONGO_URL, { bufferCommands: false });
  const db = mongoose.connection.db;

  const refsByUrl = await scanDatabase(db);
  let urls = [...refsByUrl.keys()];
  if (LIMIT > 0) urls = urls.slice(0, LIMIT);

  console.log(`Found ${refsByUrl.size} unique Blob URL(s); processing ${urls.length}.`);

  const report = {
    startedAt: new Date().toISOString(),
    mode,
    resume: RESUME,
    env: diagnoseEnv(),
    totals: {
      uniqueBlobUrls: refsByUrl.size,
      processed: 0,
      recovered: 0,
      unavailable: 0,
      skippedAlreadyRecovered: 0,
      dbRefsUpdated: 0,
      dbRefsUnchanged: 0,
      stoppedForUsageLimit: false,
    },
    notes: [
      "Announcements and store settings have no image fields in the current schema.",
      "Remote Blob objects are never deleted.",
      "Unsuccessful database references are left unchanged.",
      "Stops immediately when Vercel Blob reports a usage/blocked limit.",
    ],
    recovered: [],
    unavailable: [],
    skipped: [],
  };

  for (const oldUrl of urls) {
    report.totals.processed += 1;
    const refs = refsByUrl.get(oldUrl) || [];
    const existing = previousState.recovered[oldUrl] || urlMap[oldUrl];

    if (existing?.url && existing?.public_id) {
      const verified = APPLY ? await verifyLocalMapping(existing) : { ok: await fileExists(path.resolve(uploadDir(), existing.public_id)) };
      if (verified.ok) {
        urlMap[oldUrl] = existing;
        previousState.recovered[oldUrl] = existing;
        report.totals.skippedAlreadyRecovered += 1;
        report.skipped.push({ oldUrl, reason: "already recovered", mapping: existing, refs: refs.length });
        continue;
      }
    }

    process.stdout.write(`Recovering ${oldUrl.slice(0, 80)}... `);
    let downloaded;
    try {
      downloaded = await recoverImageBytes(oldUrl);
    } catch (error) {
      if (error instanceof UsageLimitError) {
        console.log("BLOCKED");
        report.totals.stoppedForUsageLimit = true;
        report.usageLimit = error.details;
        report.notes.push("Migration stopped: Vercel Blob usage limit / store blocked.");
        await saveJson(STATE_FILE, previousState);
        await saveJson(MAP_FILE, urlMap);
        await saveJson(REPORT_FILE, report);
        console.error("\nSTOP: Vercel Blob store is blocked by usage limit. No database updates were applied in this run beyond previously verified files.");
        console.error(JSON.stringify(error.details, null, 2));
        await mongoose.disconnect();
        process.exitCode = 2;
        return;
      }
      throw error;
    }
    if (!downloaded.ok) {
      console.log("FAIL");
      previousState.failed[oldUrl] = {
        error: downloaded.error,
        attempts: downloaded.attempts,
        at: new Date().toISOString(),
      };
      report.totals.unavailable += 1;
      report.unavailable.push({
        oldUrl,
        error: downloaded.error,
        refs: refs.map((r) => ({
          collection: r.collection,
          id: r.id,
          field: r.field,
          index: r.index,
          label: r.label,
        })),
        attempts: downloaded.attempts,
      });
      await saveJson(STATE_FILE, previousState);
      await saveJson(REPORT_FILE, report);
      continue;
    }

    const hash = createHash("sha256").update(downloaded.buffer).digest("hex");
    let mapping = null;

    if (previousState.hashIndex[hash]?.public_id) {
      const reused = previousState.hashIndex[hash];
      const localPath = path.resolve(uploadDir(), reused.public_id);
      if (await fileExists(localPath)) {
        mapping = {
          url: reused.url,
          public_id: reused.public_id,
          hash,
          deduped: true,
          sourceUrl: downloaded.sourceUrl,
        };
      }
    }

    if (!mapping) {
      if (APPLY) {
        const prefix = refs[0]?.prefix || "migrated";
        const saved = await writeLocalFile(downloaded.buffer, downloaded.contentType, prefix);
        mapping = {
          url: saved.url,
          public_id: saved.public_id,
          hash,
          deduped: false,
          sourceUrl: downloaded.sourceUrl,
          bytes: downloaded.buffer.length,
        };
      } else {
        // dry-run: validate only; invent ephemeral ids for the report/map preview
        const prefix = folderPrefix(refs[0]?.prefix || "migrated");
        const publicId = `${prefix}-dryrun-${hash.slice(0, 12)}.${detectExt(downloaded.buffer, downloaded.contentType)}`;
        mapping = {
          url: `${uploadBaseUrl()}/${publicId}`,
          public_id: publicId,
          hash,
          deduped: false,
          dryRun: true,
          sourceUrl: downloaded.sourceUrl,
          bytes: downloaded.buffer.length,
        };
      }
    }

    console.log(APPLY ? `OK → ${mapping.public_id}` : `OK (dry-run) ${mapping.bytes}B`);

    urlMap[oldUrl] = {
      url: mapping.url,
      public_id: mapping.public_id,
      hash: mapping.hash,
      sourceUrl: mapping.sourceUrl,
    };
    previousState.recovered[oldUrl] = urlMap[oldUrl];
    previousState.hashIndex[hash] = {
      url: mapping.url,
      public_id: mapping.public_id,
    };
    delete previousState.failed[oldUrl];

    report.totals.recovered += 1;
    report.recovered.push({
      oldUrl,
      newUrl: mapping.url,
      public_id: mapping.public_id,
      hash: mapping.hash,
      dryRun: Boolean(mapping.dryRun),
      deduped: Boolean(mapping.deduped),
      sourceUrl: mapping.sourceUrl,
      refs: refs.map((r) => ({
        collection: r.collection,
        id: r.id,
        field: r.field,
        index: r.index,
        label: r.label,
      })),
    });

    await saveJson(STATE_FILE, previousState);
    await saveJson(MAP_FILE, urlMap);
    await saveJson(REPORT_FILE, report);
  }

  if (APPLY) {
    const verifiedMap = {};
    const failedVerify = [];
    for (const [oldUrl, mapping] of Object.entries(urlMap)) {
      const verified = await verifyLocalMapping(mapping);
      if (verified.ok) verifiedMap[oldUrl] = mapping;
      else failedVerify.push({ oldUrl, mapping, reason: verified.reason });
    }
    report.verification = {
      verified: Object.keys(verifiedMap).length,
      failed: failedVerify,
    };
    if (failedVerify.length) {
      console.warn(`Skipping DB update for ${failedVerify.length} unverified mapping(s).`);
    }

    const allRefs = [];
    for (const [oldUrl, refs] of refsByUrl.entries()) {
      if (!verifiedMap[oldUrl]) continue;
      for (const ref of refs) allRefs.push(ref);
    }

    console.log(`Updating database references for ${allRefs.length} verified ref(s)...`);
    const updateResults = await applyDbUpdates(db, allRefs, verifiedMap);
    const updated = updateResults.filter((r) => r.updated).length;
    const unchanged = updateResults.filter((r) => !r.updated).length;
    report.totals.dbRefsUpdated = updated;
    report.totals.dbRefsUnchanged = unchanged;
    report.dbUpdates = updateResults;
  } else {
    console.log("Dry-run complete: no files written to UPLOAD_DIR and no database updates.");
  }

  report.finishedAt = new Date().toISOString();
  await saveJson(STATE_FILE, previousState);
  await saveJson(MAP_FILE, urlMap);
  await saveJson(REPORT_FILE, report);

  console.log("\nSummary");
  console.log(JSON.stringify(report.totals, null, 2));
  console.log(`Report: ${REPORT_FILE}`);
  console.log(`URL map: ${MAP_FILE}`);
  console.log(`State: ${STATE_FILE}`);

  await mongoose.disconnect();
}

main().catch(async (error) => {
  if (error instanceof UsageLimitError) {
    console.error("STOP: Vercel Blob usage limit / store blocked.");
    console.error(JSON.stringify(error.details, null, 2));
    process.exitCode = 2;
  } else {
    console.error(error);
    process.exitCode = 1;
  }
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
});
