import { readFile, writeFile } from "node:fs/promises";
import { zipSync } from "fflate";

const dist = new URL("../dist/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", dist), "utf8"));
const files = ["main.js", "manifest.json", "styles.css", "LICENSE", "THIRD_PARTY_LICENSES.txt"];
const archive = zipSync(Object.fromEntries(await Promise.all(files.map(async (name) => [
  manifest.id + "/" + name, await readFile(new URL(name, dist))
]))), { level: 9, mtime: new Date("2026-01-01T00:00:00Z") });
const name = "HTMLeditor-plus-" + manifest.version + ".zip";
await writeFile(new URL(name, dist), archive);
console.log("dist/" + name);
