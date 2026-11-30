const fs = require("fs");
const path = require("path");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name === "route.js") out.push(full);
  }
  return out;
}

const root = path.join(__dirname, "..", "src", "app");
const line = 'export { OPTIONS } from "@/lib/route";\n';
const files = walk(root);

for (const file of files) {
  let text = fs.readFileSync(file, "utf8");
  text = text.replace(/^undefined/, "");
  if (text.includes('export { OPTIONS } from "@/lib/route"')) {
    console.log("ok", path.relative(root, file));
    continue;
  }
  if (!text.includes("@/lib/route")) {
    console.log("skip", path.relative(root, file));
    continue;
  }
  fs.writeFileSync(file, line + text);
  console.log("fixed", path.relative(root, file));
}
