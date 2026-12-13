import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

async function loadModule(file) {
  const result = await build({
    entryPoints: [file],
    bundle: true, platform: "node", format: "cjs", packages: "external", write: false
  });
  const module = { exports: {} };
  const load = new Function("require", "module", "exports", result.outputFiles[0].text);
  load(createRequire(import.meta.url), module, module.exports);
  return module.exports;
}

const [documentModule, canvasModule] = await Promise.all([
  loadModule("src/document-session.ts"), loadModule("src/canvas-document.ts")
]);

test("edits and history are based on source HTML, including fragments and saved chart anchors", () => {
  const { DocumentSession } = documentModule;
  const source = '<p onclick="this.hidden=true">原文字</p>';
  const session = new DocumentSession(source);
  assert.equal(session.dirty, false);
  assert.match(session.working, /<body><p/);
  const id = session.working.match(/data-hs-id="([^"]+)"/)[1];
  session.apply({ type: "text.set", nodeId: id, before: "原文字", after: "新文字" });
  assert.equal(session.dirty, true);
  assert.match(session.working, /onclick="this.hidden=true"/);
  session.undo();
  assert.equal(session.dirty, false);
  session.redo();
  session.apply({ type: "chart.patch", chartKey: "echarts:node:" + id, before: {}, after: { title: "趋势" } });
  const first = session.snapshot();
  assert.equal(first.expected, source);
  const reopened = new DocumentSession(first.html);
  assert.match(reopened.working, new RegExp('data-hs-id="' + id + '"'));
  assert.equal(reopened.snapshot().html.match(/data-hs-chart-runtime/g).length, 1);
});

test("packages only permitted resources and keeps rewritten URLs out of persisted edits", async () => {
  const { DocumentSession } = documentModule;
  const { prepareCanvasDocument } = canvasModule;
  const source = `<html><head>
    <link href="styles/report.css" rel="stylesheet">
    <script src="https://cdn.jsdelivr.net/npm/chart.js@4"></script>
    <script src="https://example.invalid/unknown.js"></script>
    <script src="../.obsidian/private.js"></script>
  </head><body><img src="img%20a.svg"></body></html>`;
  const files = new Map([
    ["reports/styles/report.css", '@import "./theme.css" screen;'],
    ["reports/styles/theme.css", 'body { background: url("../img%20a.svg"); }'],
    ["reports/img a.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>']
  ]);
  const calls = [];
  const resources = {
    read: async (path) => { calls.push(path); return files.has(path) ? Buffer.from(files.get(path)) : null; },
    vendor: async (file) => {
      if (file === "fragment-navigation.js") return Buffer.from("/* fragment navigation */");
      return file === "chart.umd.min.js" ? Buffer.from("window.Chart = 1") : null;
    }
  };
  const session = new DocumentSession(source);
  const canvas = await prepareCanvasDocument(session.working, "reports/a.html", resources, false);
  assert.match(canvas.html, /<style>\s*@media screen\s*\{\s*body\s*\{\s*background:/);
  assert.match(canvas.html, /data:text\/javascript;base64/);
  assert.deepEqual(canvas.issues.sort(), ["../.obsidian/private.js", "https://example.invalid/unknown.js"]);
  assert.equal(calls.some((name) => name.includes(".obsidian")), false);
  const previewSrc = canvas.html.match(/<img[^>]+src="([^"]+)"/)[1];
  assert.match(previewSrc, /^data:image\/svg\+xml/);
  assert.equal(canvas.restoreAuthorUrls(previewSrc), "img%20a.svg");
  assert.match(session.snapshot().html, /styles\/report.css/);
});

test("HTML embeds isolate a heading range, keep its local styles and omit original scripts", async () => {
  const { parseHtmlEmbed, htmlEmbedMarkdown } = await loadModule("src/html-embed-fragment.ts");
  assert.deepEqual(parseHtmlEmbed(htmlEmbedMarkdown("/Reports/A B.htm", "结论|一").split("\n")[1]), {
    path: "/Reports/A B.htm", id: "结论|一", width: 600, height: 400
  });
  assert.equal(parseHtmlEmbed("https://example.com/report.html#chart"), null);
  assert.equal(parseHtmlEmbed("report.htm#chart|600x40"), null);
  const { prepareCanvasDocument } = canvasModule;
  const source = '<link href="theme.css" rel="stylesheet"><article class="report"><p>before</p><h2>结论</h2>'
    + '<p onclick="window.changed=true">keep</p><h3>more</h3><img src="local.svg"><script>window.changed=true</script>'
    + '<h2>Next</h2><p>not selected</p></article>';
  const resources = {
    read: async (name) => {
      if (name === "reports/theme.css") return Buffer.from(".report{color:teal}");
      if (name === "reports/local.svg") return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      return null;
    },
    vendor: async () => { throw new Error("Static embeds should not load scripts"); }
  };
  const output = await prepareCanvasDocument(source, "reports/report.html", resources, false, "he-section-结论");
  assert.match(output.html, /class="report"/);
  assert.match(output.html, /<p>keep<\/p><h3 id="he-section-more">more<\/h3>/);
  assert.match(output.html, /\.report\{color:teal\}/);
  assert.doesNotMatch(output.html, /not selected|<script|onclick|<p>before|<h2[^>]*>Next/);
  assert.deepEqual([...output.dependencies].sort(), ["reports/local.svg", "reports/theme.css"]);
  assert.equal(output.interactive, false);
  await assert.rejects(prepareCanvasDocument('<div id="dup">a</div><div id="dup">b</div>', "report.html", resources, false, "dup"),
    { reason: "duplicate" });
  await assert.rejects(prepareCanvasDocument('<div id="script-chart"></div><script>window.flag=true</script>', "report.html", resources, false, "script-chart"),
    { reason: "empty" });
});

test("the saved Chart.js bootstrap restores data without replacing option resolvers", async () => {
  const { injectChartOverrideBootstrap } = await loadModule("src/chart-override-bootstrap.ts");
  const canvas = {
    getAttribute: (name) => name === "data-hs-id" ? "node_chart" : null
  };
  const chart = {
    canvas,
    config: { data: { labels: ["A"], datasets: [{ data: [3] }] } },
    options: {
      get plugins() { return { title: {}, legend: {} }; },
      set plugins(value) { throw new Error("unexpected resolver replacement: " + value); }
    },
    update: () => {}, resize: () => {}
  };
  const manifest = JSON.stringify({
    "chartjs:node:node_chart": { legendVisible: true, data: { series: [{ data: [16] }] } }
  });
  const exported = injectChartOverrideBootstrap('<html><body><script data-hs-chart-manifest></script></body></html>');
  const script = exported.match(/<script data-hs-chart-runtime>([\s\S]+?)<\/script>/)[1];
  runInNewContext(script, {
    window: { Chart: { instances: { one: chart } }, setTimeout: (callback) => callback(), addEventListener: () => {} },
    document: { querySelector: (selector) => selector.startsWith("meta") ? null : { textContent: manifest } }
  });
  assert.equal(chart.config.data.datasets[0].data[0], 16);
});

test("HTML table edits keep inline tags and detect a stale cell", async () => {
  const { readHtmlTable, editHtmlTable } = await loadModule("src/html-table.ts");
  const html = '<html><head></head><body><table data-hs-id="t"><tbody><tr><td data-hs-id="a"><strong>24</strong> 件</td><td data-hs-id="b">29</td></tr></tbody></table></body></html>';
  const rows = readHtmlTable(html, "t");
  const command = editHtmlTable(html, "t", rows, new Map([["a", "32 件"], ["b", "46"]]));
  assert.deepEqual(command.html, [{ nodeId: "a", before: "<strong>24</strong> 件", after: "<strong>32</strong> 件" }]);
  assert.deepEqual(command.texts, [{ nodeId: "b", before: "29", after: "46" }]);
  assert.throws(() => editHtmlTable(html.replace("24", "28"), "t", rows, new Map([["a", "32 件"]])), /表格已修改/);
});

test("chart grid edits preserve per-point styling and reject invalid numbers", async () => {
  const { chartGrid, patchChartGrid } = await loadModule("src/chart-grid.ts");
  const data = { labels: ["A"], series: [{ name: "销量", data: [{ value: 24, itemStyle: { color: "red" } }] }] };
  assert.equal(chartGrid(data)[1][1].text, "24");
  const changed = patchChartGrid(data, new Map([["0:0", "32"]]));
  assert.deepEqual(changed.series[0].data, [{ value: 32, itemStyle: { color: "red" } }]);
  assert.equal(data.series[0].data[0].value, 24);
  assert.throws(() => patchChartGrid(data, new Map([["0:0", "abc"]])), /填入数字/);
});

test("editable markup keeps contextual table rows and discards executable content", async () => {
  const { replaceEditableContent } = await loadModule("src/core/shared/markup-fragment.ts");
  const { parseHTML } = await import("linkedom");
  const { document } = parseHTML("<html><body><table><tbody></tbody></table></body></html>");
  const body = document.querySelector("tbody");
  replaceEditableContent(body, '<tr onclick="run()"><td><strong>7</strong><a href="java&#x09;script:run()">link</a><script>run()</script></td></tr>');
  assert.equal(body.innerHTML, "<tr><td><strong>7</strong><a>link</a></td></tr>");
});

test("embedded properties only replace the JSON payload and preserve authored HTML", async () => {
  const { writeHtmlProperties, readHtmlProperties, readHtmlKnowledge } = await loadModule("src/html-knowledge.ts");
  const source = '<!DOCTYPE html>\r\n<html><head data-owner="author"><title>Original title</title></head><body>\r\n'
    + '<script>const hiddenIndexWord = 1</script><h2 id="a">Public heading</h2><p>Hello vault</p></body></html>';
  const properties = { title: "Research", tags: ["AI/research"], rating: 3, excerpt: "</script><script>" };
  const saved = writeHtmlProperties(source, properties);
  const stripData = (html) => html.replace(/\r\n<script type="application\/json" id="obsidian-frontmatter">[\s\S]*?<\/script>\r\n/, "");
  assert.equal(stripData(saved), source);
  assert.deepEqual(readHtmlProperties(saved), { properties, invalid: false });
  assert.equal(writeHtmlProperties(saved, properties), saved);
  const document = readHtmlKnowledge(saved);
  assert.deepEqual(document.anchors, [{ id: "a", label: "Public heading" }]);
  assert.equal(document.sections[0].text, "Public heading Hello vault");
  assert.doesNotMatch(document.text, /hiddenIndexWord/);
  assert.match(saved, /\\u003c\/script>/);
  assert.equal(writeHtmlProperties(saved.replace('"rating": 3', '"rating":'), properties), null);
});

test("format-aware rename and source moves rewrite only the intended href values", async () => {
  const { rewriteHtmlLinks, localDocumentLink } = await loadModule("src/html-knowledge.ts");
  const source = '<a HREF = "./B.html?x=1&amp;y=2#part%2Dtwo" data-keep=" &amp; ">Go</a>\n'
    + '<a href=\'B.html&#35;part\'>Same</a><a href="/Other/B.html">Duplicate</a>'
    + '<a href="https://example.com/B.html">External</a><a href="B.html" download>Download</a>'
    + '<a href=../Notes.md#Notes>Relocated note</a><a href="Missing.html">Absent</a>';
  const oldSource = "First/A.html";
  const known = new Set([oldSource, "First/B.html", "Other/B.html", "Notes.md"]);
  const renamed = "Targets/B & 中文's.html";
  const actual = rewriteHtmlLinks(source, oldSource, "New/Deep/A.html", new Map([["First/B.html", renamed]]), known);
  const expected = source.replace('./B.html?', '../../Targets/B%20%26%20%E4%B8%AD%E6%96%87%27s.html?')
    .replace("'B.html&#35;", "'../../Targets/B%20%26%20%E4%B8%AD%E6%96%87%27s.html&#35;")
    .replace("href=../Notes.md", "href=../../Notes.md");
  assert.equal(actual, expected);
  const baseDocument = '<!doctype html><head><base href="https://example.com/"/></head><body>' + source + '</body>';
  assert.equal(rewriteHtmlLinks(baseDocument, oldSource, "New/Deep/A.html", new Map([["First/B.html", renamed]]), known), baseDocument);
  assert.deepEqual(localDocumentLink("../../Targets/B%20%26%20%E4%B8%AD%E6%96%87%27s.html#part%2Dtwo", "New/Deep/A.html"),
    { path: renamed, fragment: "part%2Dtwo" });
});

test("HTML extraction preserves inline Chinese and gives duplicate headings distinct anchors", async () => {
  const { readHtmlKnowledge, addHeadingAnchors } = await loadModule("src/html-knowledge.ts");
  const source = '<h1>教程</h1><h2>练习</h2><p>前一段</p><h3>小节</h3><p>行内<strong>连续</strong>文本</p>'
    + '<h2>练习</h2><p>最后一段</p><script>ignored</script>';
  const info = readHtmlKnowledge(source);
  assert.deepEqual(info.anchors.filter(({ label }) => label === "练习").map(({ id }) => id), ["he-section-练习", "he-section-练习-2"]);
  assert.equal(info.sections.find(({ id }) => id === "he-section-小节").text, "小节 行内连续文本");
  assert.equal(info.sections.find(({ id }) => id === "he-section-小节").title, "教程 / 练习 / 小节");
  assert.doesNotMatch(info.text, /ignored/);
  const saved = addHeadingAnchors(source, "he-section-练习-2");
  assert.equal(saved, source.replace("<h2>练习</h2><p>最后", '<h2 id="he-section-练习-2">练习</h2><p>最后'));
  assert.deepEqual(readHtmlKnowledge(saved).anchors.map(({ id }) => id), info.anchors.map(({ id }) => id));
});

test("moving an HTML document rebases srcset candidates and leaves query and density descriptors intact", async () => {
  const { rewriteHtmlLinks, makeDocumentHref } = await loadModule("src/html-knowledge.ts");
  const source = '<img src="art.svg" srcset="data:image/png;base64,aGVsbG8= 1x, art.svg?x=1&amp;y=2 2x">';
  const before = new Set(["Old/art.svg"]);
  assert.equal(rewriteHtmlLinks(source, "Old/Page.html", "New/Page.html", new Map(), before),
    '<img src="../Old/art.svg" srcset="data:image/png;base64,aGVsbG8= 1x, ../Old/art.svg?x=1&amp;y=2 2x">');
  assert.equal(makeDocumentHref("Old/Page.html", "Old/Page.html", "chapter", "assets/"), "../Page.html#chapter");
});
