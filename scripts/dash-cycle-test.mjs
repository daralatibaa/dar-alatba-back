import fs from "node:fs";

const API = "https://www.daralatba.com";
const BACK = "https://dar-alatba-back-blond.vercel.app";
const cat = "6b02dc7d53c5a5cf54a464e2";
const imgA = `${process.env.TEMP}\\test-a.png`;
const imgB = `${process.env.TEMP}\\test-b.png`;
const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");

async function main() {
  console.log("1) ADD");
  const addBody = new FormData();
  addBody.append("nameAr", `اختبار داش ${stamp}`);
  addBody.append("nameEn", `Dash Test ${stamp}`);
  addBody.append("descriptionAr", "وصف مؤقت");
  addBody.append("descriptionEn", "Temp desc");
  addBody.append("price", "150");
  addBody.append("stock", "2");
  addBody.append("category", cat);
  addBody.append("isActive", "true");
  addBody.append("images", new Blob([fs.readFileSync(imgA)], { type: "image/png" }), "test-a.png");

  const addRes = await fetch(`${API}/addProduct`, { method: "POST", body: addBody }).then((r) => r.json());
  if (!addRes.success) throw new Error("ADD failed: " + addRes.message);
  const id = addRes.data._id;
  console.log({ ok: true, id, name: addRes.data.nameAr });

  console.log("2) LIST");
  const list1 = await fetch(`${API}/getAllProducts`).then((r) => r.json());
  const hit1 = (list1.data || []).find((p) => p._id === id);
  console.log(hit1 ? { found: true, name: hit1.nameAr, price: hit1.price } : { found: false });
  if (!hit1) throw new Error("Product not in list after add");

  console.log("3) UPDATE IMAGE");
  const updBody = new FormData();
  updBody.append("nameAr", `اختبار داش محدث ${stamp}`);
  updBody.append("nameEn", `Dash Test Updated ${stamp}`);
  updBody.append("descriptionAr", "وصف محدث");
  updBody.append("descriptionEn", "Updated");
  updBody.append("price", "175");
  updBody.append("stock", "4");
  updBody.append("category", cat);
  updBody.append("isActive", "true");
  updBody.append("keepImages", "[]");
  updBody.append("newImageColorIds", "[null]");
  updBody.append("images", new Blob([fs.readFileSync(imgB)], { type: "image/png" }), "test-b.png");
  const upd = await fetch(`${API}/updateProduct/${id}`, { method: "PUT", body: updBody }).then((r) => r.json());
  console.log({
    ok: upd.success,
    name: upd.data?.nameAr,
    price: upd.data?.price,
    imgB: String(upd.data?.images?.[0]?.url || "").includes("test-b"),
  });
  if (!upd.success) throw new Error("UPDATE failed: " + upd.message);

  console.log("4) LIST AFTER UPDATE");
  const list2 = await fetch(`${API}/getAllProducts`).then((r) => r.json());
  const hit2 = (list2.data || []).find((p) => p._id === id);
  console.log(
    hit2
      ? {
          found: true,
          name: hit2.nameAr,
          price: hit2.price,
          imgB: String(hit2.images?.[0]?.url || "").includes("test-b"),
        }
      : { found: false },
  );
  if (!hit2 || hit2.price !== 175) throw new Error("List stale after update");

  console.log("5) DELETE");
  const del = await fetch(`${API}/deleteProduct/${id}`, { method: "DELETE" }).then((r) => r.json());
  console.log(del);
  if (!del.success) throw new Error("DELETE failed: " + del.message);

  console.log("6) GONE?");
  const list3 = await fetch(`${API}/getAllProducts`).then((r) => r.json());
  const goneList = !(list3.data || []).some((p) => p._id === id);
  const detail = await fetch(`${BACK}/getProductDetails/${id}`).then((r) => r.json());
  console.log({ goneList, detailSuccess: detail.success, detailMsg: detail.message });
  if (!goneList || detail.success) throw new Error("Product still visible after delete");

  console.log("ALL STEPS PASSED");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
