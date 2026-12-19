import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { chromium } from "playwright";
import { parseHTML } from "linkedom";

const executablePath = process.env.SIERRA_TEST_CHROMIUM;

async function bundle(file, platform = "node", initial = {}) {
  const built = await build({ entryPoints: [file], bundle: true, platform, write: false,
    format: platform === "node" ? "cjs" : "iife", ...initial });
  return built.outputFiles[0].text;
}

async function load(file) {
  const module = { exports: {} };
  new Function("require", "module", "exports", await bundle(file, "node", { packages: "external" }))
    (createRequire(import.meta.url), module, module.exports);
  return module.exports;
}

test("interactive text saves survive read/edit renders without changing other app states", {
  skip: !executablePath && "Set SIERRA_TEST_CHROMIUM to a local Chromium executable"
}, async () => {
  const { DocumentSession } = await load("src/document-session.ts");
  const { prepareCanvasDocument } = await load("src/canvas-document.ts");
  const { canEditRichText } = await load("src/core/editor-runtime/dom.ts");
  const assets = new Map([
    ["read-overrides.js", await bundle("src/read-overrides.ts", "browser")],
    ["fragment-navigation.js", await bundle("src/fragment-navigation.ts", "browser")],
    // Start the production manager without opening a host or rendering an inspector.
    ["editor.js", (await build({
      stdin: { contents: "import {DynamicNodeManager} from './src/core/editor-runtime/dynamic-nodes'; window.testStart = () => { const manager = new DynamicNodeManager(); manager.start(); return manager; }; addEventListener('DOMContentLoaded',()=>{window.testManager=window.testStart()});", resolveDir: process.cwd() },
      bundle: true, platform: "browser", format: "iife", write: false
    })).outputFiles[0].text],
    ["echarts.min.js", "/* No charts in synthetic fixture */"]
  ]);
  const resources = { read: async () => null, vendor: async (name) => {
    const script = assets.get(name);
    if (!script) throw new Error("Missing test browser asset " + name);
    return Buffer.from(script);
  }};
  const authorScript = `
      window.render = (step = 0) => {
        document.querySelector("#static").textContent = step === 1 ? "Different screen" : "Old static";
        document.querySelector("#app").innerHTML = [0,2].includes(step)
          ? (step === 2 ? '<h2 data-key="another">Old dynamic</h2>' : '') + '<h2 data-key="expected">Old dynamic</h2><p>No edits</p>'
          : step === 3 ? '<h2 data-key="expected">Other state</h2>'
          : '<h2 data-key="another">Old dynamic</h2>';
        document.querySelector("#legacy").innerHTML = '<p>Independent row</p>';
      };
      render();`;
  const source = `<!doctype html><html><head></head><body>
      <h2 id="static">Old static</h2><div id="app"></div>
      <div id="legacy" data-hs-dyn-patches='{"0":{"text":"Legacy content"}}'></div>
      <div id="inline"><strong>Styled</strong> copy</div>
      <article id="layout"><div><p>Flow text</p></div><canvas></canvas></article>
      <script>${authorScript}</script></body></html>`;
  const session = new DocumentSession(source);
  const localDocument = parseHTML(session.working).document;
  assert.equal(canEditRichText(localDocument.querySelector("#inline")), true);
  assert.equal(canEditRichText(localDocument.querySelector("#layout")), false);

  const browser = await chromium.launch({ executablePath, headless: true });
  const errors = [];
  try {
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    async function open(prepared) {
      await page.goto("about:blank");
      await page.evaluate((html) => {
        const iframe = document.createElement("iframe");
        iframe.sandbox = "allow-scripts";
        iframe.srcdoc = html;
        document.body.append(iframe);
      }, prepared.html);
      await page.frameLocator("iframe").locator("#static").waitFor();
      return page.frames()[1];
    }
    const before = await open(await prepareCanvasDocument(session.working, "demo.html", resources, true));
    await before.waitForFunction(() => window.testManager);
    const commands = await before.evaluate(() => {
      const pairs = [["#static","New static"], ["[data-key=expected]","New dynamic"]];
      return pairs.flatMap(([selector, after]) => {
        const node = document.querySelector(selector);
        const before = node.textContent;
        node.textContent = after;
        return window.testManager.convert({ type: "text.set", nodeId: node.dataset.hsId, before, after });
      });
    });
    for (const command of commands) session.apply(command);
    const inline = localDocument.querySelector("#inline");
    const markup = inline.innerHTML;
    session.apply({ type: "text.patchStyle", nodeId: inline.getAttribute("data-hs-id"), before: markup, after: markup.replace("Styled", "Still styled") });
    const saved = session.snapshot();
    assert.equal(parseHTML(saved.html).document.querySelector("script").textContent, authorScript);
    assert.equal(parseHTML(saved.html).document.querySelector("#inline strong").textContent, "Still styled");
    assert.equal(parseHTML(saved.html).document.querySelector("#static").textContent, "New static");

    for (const editor of [false, true]) {
      const prepared = await prepareCanvasDocument(new DocumentSession(saved.html).working, "demo.html", resources, editor);
      assert.equal(prepared.legacyDynamicText, true);
      assert.match(prepared.html, /connect-src 'none'/);
      const frame = await open(prepared);
      await frame.waitForFunction(() => document.querySelector("#static").textContent === "New static"
        && document.querySelector("[data-key=expected]").textContent === "New dynamic");
      assert.equal(await frame.locator("#inline strong").textContent(), "Still styled");
      if (!editor) assert.equal(await frame.locator("#legacy p").textContent(), "Independent row");
      await frame.evaluate(() => render(1));
      assert.equal(await frame.locator("#static").textContent(), "Different screen");
      assert.equal(await frame.locator("[data-key=another]").textContent(), "Old dynamic");
      await frame.evaluate(() => render(2));
      await frame.waitForFunction(() => document.querySelector("#static").textContent === "New static"
        && document.querySelector("[data-key=expected]").textContent === "New dynamic");
      assert.equal(await frame.locator("[data-key=another]").textContent(), "Old dynamic");
      await frame.evaluate(() => render(3));
      assert.equal(await frame.locator("[data-key=expected]").textContent(), "Other state");
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
