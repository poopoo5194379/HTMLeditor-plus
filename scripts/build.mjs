import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { deflateSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
const readSource = async (file) => (await readFile(file, "utf8")).replace(/\r\n/g, "\n");

const vendors = {
  "chart.umd.min.js": "chart.js/dist/chart.umd.js",
  "d3.min.js": "d3/dist/d3.min.js",
  "echarts.min.js": "echarts/dist/echarts.min.js",
  "echarts-wordcloud.min.js": "echarts-wordcloud/dist/echarts-wordcloud.min.js",
  "plotly.min.js": "plotly.js-dist-min/plotly.min.js"
};

const browserOptions = {
  absWorkingDir: root,
  entryPoints: ["src/core/editor-runtime/index.ts"],
  bundle: true,
  minify: true,
  legalComments: "inline",
  platform: "browser",
  target: "es2022",
  format: "iife",
  write: false
};

const editor = await build({
  ...browserOptions,
  plugins: [{
    name: "private-frame-transport",
    setup(plugin) {
      plugin.onResolve({ filter: /^\.\/protocol$/ }, ({ importer }) => {
        if (dirname(importer) === join(root, "src", "core", "editor-runtime")) {
          return { path: join(root, "src", "frame-protocol.ts") };
        }
      });
    }
  }]
});

const fragmentNavigation = await build({
  ...browserOptions,
  entryPoints: ["src/fragment-navigation.ts"]
});

const overrides = await build({ ...browserOptions, entryPoints: ["src/read-overrides.ts"] });

const bootstrap = await readSource(join(root, "src", "frame-bootstrap.js"));
const previewEntry = await readSource(join(root, "src", "chart-preview.ts.txt"));
const preview = await build({
  ...browserOptions,
  plugins: [{
    name: "chart-preview-entry",
    setup(plugin) {
      plugin.onLoad({ filter: /editor-runtime[\\/]index\.ts$/ }, async ({ path }) => {
        const contents = await readSource(path);
        const start = "new EditorRuntime().start();";
        if (!contents.includes(start)) throw new Error("HTMLeditor+ runtime entry changed");
        return { contents: contents.replace(start, () => previewEntry), loader: "ts" };
      });
    }
  }]
});

const sources = Object.fromEntries(await Promise.all(Object.entries(vendors).map(async ([name, source]) =>
  [name, await readFile(join(root, "node_modules", source), "utf8")]
)));
sources["fragment-navigation.js"] = fragmentNavigation.outputFiles[0].text;
sources["read-overrides.js"] = overrides.outputFiles[0].text;
sources["editor.js"] = bootstrap.replace("/* EDITOR_ENTRY */", () => editor.outputFiles[0].text);
sources["chart-preview.js"] = preview.outputFiles[0].text;

// Keep each offline runtime independently decompressible on first use.
const compressedAssets = Object.fromEntries(Object.entries(sources).map(([name, script]) => {
  const compressed = deflateSync(new TextEncoder().encode(script), { level: 9 });
  return [name, Buffer.from(compressed).toString("base64")];
}));

const licenses = {
  "chart.js": ["LICENSE.md"],
  d3: ["LICENSE"],
  echarts: ["LICENSE", "NOTICE"],
  fflate: ["LICENSE"],
  "plotly.js-dist-min": ["LICENSE"],
  linkedom: ["LICENSE"],
  parse5: ["LICENSE"],
  postcss: ["LICENSE"],
  "postcss-value-parser": ["LICENSE"],
  zod: ["LICENSE"],
  zrender: ["LICENSE"]
};
const notices = await Promise.all(Object.entries(licenses).map(async ([vendor, names]) => {
  const texts = await Promise.all(names.map((name) => readFile(join(root, "node_modules", vendor, name), "utf8")));
  return vendor + "\n" + texts.join("\n\n");
}));
notices.push(await readFile(join(root, "THIRD_PARTY_NOTICE.md"), "utf8"));
const noticeText = notices.join("\n\n").replace(/\r\n/g, "\n");
const projectLicense = (await readFile(join(root, "LICENSE"), "utf8")).replace(/\r\n/g, "\n");

await mkdir(dist, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: ["src/main.ts"],
  bundle: true,
  format: "cjs",
  // Use browser builds of dependencies such as PostCSS. Vault files are read via Obsidian.
  platform: "browser",
  target: "es2022",
  minify: true,
  external: ["obsidian", "@codemirror/*", "@lezer/*"],
  alias: { canvas: join(root, "node_modules/linkedom/commonjs/canvas-shim.cjs") },
  legalComments: "inline",
  banner: { js: "/*!\n" + (projectLicense + "\n" + noticeText).replaceAll("*/", "* /") + "\n*/" },
  outfile: join(dist, "main.js"),
  plugins: [{
    name: "embedded-offline-assets",
    setup(plugin) {
      plugin.onResolve({ filter: /^html-editor-plus-runtime$/ }, () => ({
        path: "runtime-assets", namespace: "embedded-assets"
      }));
      plugin.onLoad({ filter: /.*/, namespace: "embedded-assets" }, () => ({
        contents: JSON.stringify(compressedAssets), loader: "json"
      }));
    }
  }]
});

const mainSize = (await stat(join(dist, "main.js"))).size;
if (mainSize > 5_000_000) throw new Error(`main.js exceeds the Sync Standard file limit (${mainSize} bytes)`);
console.log(`main.js: ${mainSize} bytes`);

for (const file of ["manifest.json", "styles.css", "LICENSE"]) {
  await copyFile(join(root, file), join(dist, file));
}
await writeFile(join(dist, "THIRD_PARTY_LICENSES.txt"), noticeText);
