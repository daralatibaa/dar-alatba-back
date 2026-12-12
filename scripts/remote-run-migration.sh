#!/usr/bin/env bash
set -euo pipefail

ROOT=/var/www/d7fa205b-7ca6-453c-8073-f91205f11e0a
APP="$ROOT/deploys/current"
UPLOADS="$ROOT/storage/uploads"
BACKUP_DIR="$ROOT/storage/backups"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
MODE="${1:-dry-run}"

cd "$APP"

# Load runtime env from the live Next.js process (Enhance injects secrets there).
PID=$(pgrep -n -f 'next-server' || true)
if [ -z "${PID}" ]; then
  echo "ERROR: next-server process not found" >&2
  exit 1
fi

ENV_TMP=$(mktemp)
tr '\0' '\n' < "/proc/${PID}/environ" > "$ENV_TMP"
while IFS= read -r line; do
  case "$line" in
    MONGO_URL=*|UPLOAD_DIR=*|UPLOAD_BASE_URL=*|BLOB_READ_WRITE_TOKEN=*|STOREFRONT_BASE_URLS=*)
      export "$line"
      ;;
  esac
done < "$ENV_TMP"
rm -f "$ENV_TMP"

export UPLOAD_DIR="${UPLOAD_DIR:-../../storage/uploads}"
export UPLOAD_BASE_URL="${UPLOAD_BASE_URL:-https://api.daralatba.com/uploads}"

echo "APP=$APP"
echo "PID=$PID"
echo "UPLOAD_DIR=$UPLOAD_DIR"
echo "UPLOAD_RESOLVED=$(realpath "$UPLOAD_DIR")"
echo "UPLOAD_BASE_URL=$UPLOAD_BASE_URL"
echo "BLOB_TOKEN_SET=$([ -n "${BLOB_READ_WRITE_TOKEN:-}" ] && echo yes || echo no)"
echo "MONGO_SET=$([ -n "${MONGO_URL:-}" ] && echo yes || echo no)"

if [ ! -d "$UPLOADS" ]; then
  echo "ERROR: uploads dir missing: $UPLOADS" >&2
  exit 1
fi
touch "$UPLOADS/.write_test" && rm "$UPLOADS/.write_test"

mkdir -p "$BACKUP_DIR"
export PATH="$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" | tail -1)/bin:$PATH"
command -v node
node -v

if [ "$MODE" = "backup" ] || [ "$MODE" = "apply" ]; then
  echo "Creating database backup..."
  export STAMP="${STAMP:-$(date -u +%Y%m%dT%H%M%SZ)}"
  node <<'NODE'
import mongoose from "mongoose";
import { mkdir, writeFile } from "fs/promises";
import path from "path";

const root = "/var/www/d7fa205b-7ca6-453c-8073-f91205f11e0a";
const stamp = process.env.STAMP || new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.join(root, "storage", "backups", `pre-blob-migrate-${stamp}`);
await mkdir(outDir, { recursive: true });
await mongoose.connect(process.env.MONGO_URL, { bufferCommands: false });
const db = mongoose.connection.db;
const cols = await db.listCollections().toArray();
const summary = [];
for (const col of cols) {
  const name = col.name;
  const docs = await db.collection(name).find({}).toArray();
  await writeFile(path.join(outDir, `${name}.json`), JSON.stringify(docs, null, 2));
  summary.push({ collection: name, count: docs.length });
}
await writeFile(path.join(outDir, "_summary.json"), JSON.stringify({ createdAt: new Date().toISOString(), summary }, null, 2));
console.log(JSON.stringify({ backupDir: outDir, summary }, null, 2));
await mongoose.disconnect();
NODE
fi

if [ "$MODE" = "backup" ]; then
  exit 0
fi

if [ "$MODE" = "dry-run" ]; then
  node scripts/migrate-blob-images.mjs --dry-run --limit 5
  exit 0
fi

if [ "$MODE" = "apply" ]; then
  node scripts/migrate-blob-images.mjs --apply --resume
  exit 0
fi

echo "Usage: $0 [dry-run|backup|apply]" >&2
exit 1
