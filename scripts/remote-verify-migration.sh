#!/usr/bin/env bash
set -euo pipefail

ROOT=/var/www/d7fa205b-7ca6-453c-8073-f91205f11e0a
APP="$ROOT/deploys/current"
UPLOADS="$ROOT/storage/uploads"
cd "$APP"

PID=$(pgrep -n -f next-server || true)
ENV_TMP=$(mktemp)
tr '\0' '\n' < "/proc/${PID}/environ" > "$ENV_TMP"
while IFS= read -r line; do
  case "$line" in
    MONGO_URL=*|UPLOAD_DIR=*|UPLOAD_BASE_URL=*|BLOB_READ_WRITE_TOKEN=*)
      export "$line"
      ;;
  esac
done < "$ENV_TMP"
rm -f "$ENV_TMP"

export PATH="$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" | tail -1)/bin:$PATH"

echo "=== STORAGE ==="
echo "UPLOADS=$UPLOADS"
echo "FILE_COUNT=$(ls -1 "$UPLOADS" | wc -l)"
du -sh "$UPLOADS"
du -sb "$UPLOADS"

echo "=== SAMPLE LOCAL FILE VIA NEXT ==="
SAMPLE=$(ls "$UPLOADS" | head -1)
echo "SAMPLE=$SAMPLE"
curl -sI "http://127.0.0.1:3000/uploads/${SAMPLE}" | head -20
echo "BYTES=$(curl -s "http://127.0.0.1:3000/uploads/${SAMPLE}" | wc -c)"

echo "=== ORDER RECEIPT SAMPLE VIA NEXT ==="
ORDER_SAMPLE=$(ls "$UPLOADS"/orders-* 2>/dev/null | head -1 || true)
if [ -n "${ORDER_SAMPLE}" ]; then
  echo "ORDER_SAMPLE=$(basename "$ORDER_SAMPLE")"
  curl -sI "http://127.0.0.1:3000/uploads/$(basename "$ORDER_SAMPLE")" | head -15
fi

echo "=== DB REMAINING BLOB + SAMPLE PRODUCT ==="
node <<'NODE'
import mongoose from "mongoose";

await mongoose.connect(process.env.MONGO_URL, { bufferCommands: false });
const db = mongoose.connection.db;
const blobRe = /blob\.vercel-storage\.com/i;
const localRe = /api\.daralatba\.com\/uploads\//i;

const remaining = [];
const products = await db.collection("products").find({}).toArray();
let productLocal = 0;
let productBlob = 0;
for (const p of products) {
  for (const img of p.images || []) {
    if (blobRe.test(img?.url) || blobRe.test(img?.public_id)) {
      productBlob += 1;
      remaining.push({ collection: "products", id: String(p._id), field: "images", url: img.url });
    }
    if (localRe.test(img?.url)) productLocal += 1;
  }
}

const categories = await db.collection("categories").find({}).toArray();
let catLocal = 0;
let catBlob = 0;
for (const c of categories) {
  for (const field of ["image", "sizeChart"]) {
    const img = c[field];
    if (!img) continue;
    if (blobRe.test(img?.url) || blobRe.test(img?.public_id)) {
      catBlob += 1;
      remaining.push({ collection: "categories", id: String(c._id), field, url: img.url });
    }
    if (localRe.test(img?.url)) catLocal += 1;
  }
}

const orders = await db.collection("orders").find({}).toArray();
let orderBlob = 0;
let orderLocal = 0;
let orderItemBlob = 0;
let orderItemLocal = 0;
for (const o of orders) {
  const t = o.transferImage;
  if (t) {
    if (blobRe.test(t.url) || blobRe.test(t.public_id)) {
      orderBlob += 1;
      remaining.push({ collection: "orders", id: String(o._id), field: "transferImage", url: t.url });
    }
    if (localRe.test(t.url)) orderLocal += 1;
  }
  for (const item of o.items || []) {
    if (blobRe.test(item?.image)) {
      orderItemBlob += 1;
      remaining.push({ collection: "orders", id: String(o._id), field: "items.image", url: item.image });
    }
    if (localRe.test(item?.image)) orderItemLocal += 1;
  }
}

const customers = await db.collection("customers").find({}).toArray();
let cartBlob = 0;
let cartLocal = 0;
for (const c of customers) {
  for (const item of c.cart || []) {
    if (blobRe.test(item?.image)) {
      cartBlob += 1;
      remaining.push({ collection: "customers", id: String(c._id), field: "cart.image", url: item.image });
    }
    if (localRe.test(item?.image)) cartLocal += 1;
  }
}

const sampleProduct = products.find((p) => (p.images || []).some((i) => localRe.test(i?.url)));
console.log(JSON.stringify({
  counts: {
    productLocal,
    productBlob,
    catLocal,
    catBlob,
    orderLocal,
    orderBlob,
    orderItemLocal,
    orderItemBlob,
    cartLocal,
    cartBlob,
    remainingTotal: remaining.length,
  },
  remaining,
  sampleProduct: sampleProduct ? {
    id: String(sampleProduct._id),
    nameAr: sampleProduct.nameAr,
    imageUrl: sampleProduct.images[0]?.url,
    public_id: sampleProduct.images[0]?.public_id,
  } : null,
}, null, 2));
await mongoose.disconnect();
NODE

echo "=== PERSIST MAP COPY ==="
mkdir -p "$ROOT/storage/migration-state"
cp -a "$APP/scripts/migration-state/." "$ROOT/storage/migration-state/" 2>/dev/null || true
ls -la "$ROOT/storage/migration-state" | head -20
echo "=== BACKUP DIR ==="
du -sh "$ROOT/storage/backups"/* 2>/dev/null | head -20
ls -la "$ROOT/storage/backups" | head -20
