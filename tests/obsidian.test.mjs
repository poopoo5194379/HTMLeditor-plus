import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { parseHTML } from "linkedom";

const executable = process.env.SIERRA_OBSIDIAN_EXE;
const pluginId = "sierrastudio-html-editor";
const fixture = "Chart report.html";

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function until(operation, description, timeout = 12_000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await operation();
      if (value) return value;
    } catch (error) { last = error; }
    await delay(120);
  }
  throw new Error("Timed out: " + description, { cause: last });
}

async function withTestVault(run, prepare = async () => {}) {
  assert.ok(executable, "Set SIERRA_OBSIDIAN_EXE to your desktop Obsidian executable");
  const root = await mkdtemp(join(tmpdir(), "sierra-obsidian-test-"));
  const vault = join(root, "vault");
  const profile = join(root, "profile");
  const config = join(vault, ".obsidian");
  const plugin = join(config, "plugins", pluginId);
  let process;
  try {
    await mkdir(profile, { recursive: true });
    await mkdir(config, { recursive: true });
    await cp(new URL("./fixtures/", import.meta.url), vault, { recursive: true });
    await mkdir(plugin, { recursive: true });
    for (const asset of ["main.js", "manifest.json", "styles.css"]) {
      await cp(new URL("../dist/" + asset, import.meta.url), join(plugin, asset));
    }
    await writeFile(join(plugin, "data.json"), JSON.stringify({ language: "zh" }));
    await prepare(vault);
    await writeFile(join(profile, "obsidian.json"), JSON.stringify({
      vaults: { sierrastudiotest: { path: vault, ts: Date.now(), open: true } }
    }));
    await writeFile(join(config, "community-plugins.json"), JSON.stringify([pluginId]));
    const port = await freePort();
    process = spawn(executable, ["--user-data-dir=" + profile, "--remote-debugging-port=" + port],
      { windowsHide: true, stdio: "ignore" });
    const url = "http://127.0.0.1:" + port;
    await until(async () => (await fetch(url + "/json/version")).ok, "new Obsidian instance", 25_000);
    const browser = await chromium.connectOverCDP(url);
    try {
      const context = browser.contexts()[0];
      const page = await until(async () => {
        for (const candidate of context.pages()) {
          if (await candidate.evaluate(() => !!window.app?.workspace?.layoutReady).catch(() => false)) return candidate;
        }
      }, "test vault renderer", 25_000);
      const observedErrors = [];
      page.on("pageerror", (error) => observedErrors.push(error.message));
      const vaultName = await page.evaluate(() => window.app.vault.getName());
      assert.equal(vaultName, "vault");
      await page.evaluate(async (id) => {
        const plugins = window.app.plugins;
        if (!plugins.isEnabled()) await plugins.setEnable(true);
        if (!plugins.getPlugin(id)) await plugins.enablePluginAndSave(id);
      }, pluginId);
      await until(() => page.evaluate((id) => !!window.app.plugins.getPlugin(id), pluginId), "plugin loaded");
      await page.keyboard.press("Escape");
      await run({ page, vault, observedErrors });
    } finally {
      await browser.close();
    }
  } finally {
    if (process?.pid && process.exitCode === null && !process.killed) {
      process.kill();
      await Promise.race([once(process, "exit"), delay(1500)]);
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 220 });
  }
}

test("Obsidian opens, edits and saves an interactive HTML file", { timeout: 190_000 }, () => withTestVault(async ({ page, vault, observedErrors }) => {
  assert.ok(await page.evaluate(() => !!window.app.vault.getFileByPath("Chart report.html")));
  const file = page.locator(".nav-file-title").filter({ hasText: "Chart report" });
  await file.first().click({ timeout: 8000 });
  const frame = page.frameLocator('iframe[title="HTML 画布"]');
  const heading = frame.locator("#headline");
  await heading.waitFor({ timeout: 12_000 });
  await page.getByRole("button", { name: "HTML 文件属性", exact: true }).click();
  await page.getByRole("button", { name: "添加属性", exact: true }).click();
  await page.getByRole("textbox", { name: "属性名", exact: true }).fill("chartReview");
  await page.getByRole("textbox", { name: "属性值", exact: true }).fill("pending");
  await page.getByRole("button", { name: "保存属性", exact: true }).click();
  await page.getByText("HTML 属性已保存", { exact: true }).first().waitFor();
  assert.equal(await heading.textContent(), "季度渠道报告");
  assert.equal(await heading.evaluate((element) => getComputedStyle(element).color), "rgb(24, 83, 113)");
  assert.equal(await frame.locator("#sample").evaluate((image) => image.naturalWidth), 24);
  await until(() => frame.locator("#echart").evaluate((node) => window.echarts.getInstanceByDom(node)?.getOption().series.length), "ECharts");
  await frame.locator("#cloud canvas").first().waitFor();
  assert.equal(await frame.locator("#cloud").evaluate((node) =>
    window.echarts.getInstanceByDom(node).getOption().series[0].type), "wordCloud");
  assert.equal(await frame.locator("#chartjs").evaluate((node) => window.Chart.getChart(node).data.datasets[0].data[1]), 9);
  await frame.locator("#plotly svg.main-svg").first().waitFor();
  await until(() => frame.locator("#built-in").evaluate((node) => window.echarts.getInstanceByDom(node)?.getOption().series[0].data[1]?.value === 18), "HTMLeditor+ chart preview");
  await frame.locator("#check").click();
  assert.equal(await frame.locator("#check").textContent(), "交互正常");
  assert.equal(await heading.evaluate(() => {
    try { window.parent.document; return true; } catch { return false; }
  }), false);
  await page.getByRole("button", { name: "进入编辑", exact: true }).click();
  const status = page.locator(".ss-html-status");
  await until(async () => await status.textContent() === "编辑", "edit mode");
  await heading.dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("修改后的季度渠道报告");
  await page.keyboard.press("Control+s");
  await until(async () => (await readFile(join(vault, fixture), "utf8")).includes("修改后的季度渠道报告"), "save edited text");
  assert.match(await readFile(join(vault, fixture), "utf8"), /"chartReview": "pending"/);
  await frame.locator("#echart canvas").first().click();
  const chartTitle = page.getByLabel("图表标题", { exact: true });
  await chartTitle.waitFor();
  await chartTitle.fill("更新后的销量");
  await page.getByText("图表数据 JSON", { exact: true }).click();
  const chartData = page.getByLabel("图表数据（JSON）", { exact: true });
  const data = JSON.parse(await chartData.inputValue());
  data.series[0].data = [18, 25, 37];
  await chartData.fill(JSON.stringify(data));
  await page.getByRole("button", { name: "应用图表更改", exact: true }).click();
  await until(() => frame.locator("#echart").evaluate((node) => window.echarts.getInstanceByDom(node).getOption().series[0].data[2] === 37), "changed chart data");
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await until(() => frame.locator("#echart").evaluate((node) => window.echarts.getInstanceByDom(node)?.getOption().series[0].data[2] === 29), "undo chart");
  await page.getByRole("button", { name: "重做", exact: true }).click();
  await until(() => frame.locator("#echart").evaluate((node) => window.echarts.getInstanceByDom(node)?.getOption().series[0].data[2] === 37), "redo chart");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await frame.locator("#built-in canvas").first().click();
  await chartTitle.fill("已更新的内置图表");
  await page.getByRole("button", { name: "应用图表更改", exact: true }).click();
  await until(() => frame.locator("#built-in").evaluate((node) => window.echarts.getInstanceByDom(node).getOption().title[0].text === "已更新的内置图表"), "updated HTMLeditor+ built-in chart");
  await frame.locator("#chartjs").click();
  await page.getByRole("button", { name: "以表格编辑图表数据", exact: true }).click();
  const grid = page.locator(".ss-html-data-modal");
  await grid.getByLabel("第 2 行，触达", { exact: true }).fill("12");
  await grid.getByRole("button", { name: "应用数据", exact: true }).click();
  await until(() => frame.locator("#chartjs").evaluate((node) => window.Chart.getChart(node).data.datasets[0].data[1] === 12), "updated Chart.js chart");

  await frame.locator("#data-table strong").click();
  await page.getByRole("button", { name: "编辑表格数据", exact: true }).click();
  await grid.getByLabel("第 2 行，第 2 列", { exact: true }).fill("32 件");
  await grid.getByLabel("第 3 行，第 2 列", { exact: true }).fill("46");
  await grid.getByRole("button", { name: "应用数据", exact: true }).click();
  await until(() => frame.locator("#data-table strong").textContent().then((value) => value === "32"), "rich table edit");
  assert.equal(await frame.locator("#data-table tbody tr").last().locator("td").last().textContent(), "46");

  await heading.click();
  await page.getByRole("button", { name: "样式", exact: true }).click();
  await page.getByLabel("字号（px）", { exact: true }).fill("35");
  await page.getByLabel("字体颜色", { exact: true }).fill("#d32458");
  await page.getByRole("button", { name: "应用文字样式", exact: true }).click();
  await until(() => heading.evaluate((el) => el.style.fontSize === "35px" && el.style.color === "rgb(211, 36, 88)"), "font size and color");

  await page.getByRole("button", { name: "布局", exact: true }).click();
  await page.getByLabel("宽度（px）").fill("310");
  await page.getByRole("button", { name: "应用尺寸", exact: true }).click();
  await until(() => heading.evaluate((element) => element.style.width === "310px"), "element sizing");

  const module = frame.locator("#module-to-move");
  await frame.getByRole("heading", { name: "测试模块" }).click();
  await page.getByRole("combobox", { name: "选择父级模块" }).selectOption({ label: "<article>#module-to-move" });
  await page.getByRole("button", { name: "自由定位", exact: true }).click();
  await page.getByLabel("X（px）", { exact: true }).fill("116");
  await page.getByLabel("Y（px）", { exact: true }).fill("42");
  await page.getByRole("button", { name: "应用位置", exact: true }).click();
  await until(() => module.evaluate((el) => el.style.left === "116px" && el.style.top === "42px"), "module coordinates");
  await page.getByRole("button", { name: "右移", exact: true }).click();
  await until(() => module.evaluate((el) => el.style.left === "126px"), "module nudge");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.locator(".notice").filter({ hasText: "保存成功 · Chart report.html" }).first().waitFor({ timeout: 8000 });
  const saved = await until(async () => {
    const text = await readFile(join(vault, fixture), "utf8");
    return text.includes("已更新的内置图表") && text.includes("310px") ? text : false;
  }, "save chart");
  assert.match(saved, /src="assets\/report\.js"/);
  assert.doesNotMatch(saved, /sierra=|data:text\/javascript;base64/);
  const manifestNode = parseHTML(saved).document.querySelector("meta[data-hs-chart-manifest]");
  const manifest = JSON.parse(manifestNode.getAttribute("content"));
  assert.deepEqual(Object.entries(manifest).find(([key]) => key.startsWith("chartjs:"))?.[1].data.series[0].data, [5, 12, 7]);
  await page.evaluate(() => window.app.workspace.getLeavesOfType("sierrastudio-html")[0]?.detach());
  await file.first().click();
  await until(() => frame.locator("#echart").evaluate((node) => window.echarts.getInstanceByDom(node)?.getOption().series[0].data[2] === 37), "chart overrides after reopening");
  assert.equal(await heading.textContent(), "修改后的季度渠道报告");
  assert.equal(await heading.evaluate((element) => element.style.width), "310px");
  assert.equal(await heading.evaluate((element) => element.style.fontSize), "35px");
  assert.equal(await heading.evaluate((element) => element.style.color), "rgb(211, 36, 88)");
  assert.equal(await module.evaluate((element) => element.style.left), "126px");
  assert.equal(await frame.locator("#data-table strong").textContent(), "32");
  assert.equal(await frame.locator("#data-table tbody tr").last().locator("td").last().textContent(), "46");
  await until(() => frame.locator("#chartjs").evaluate((node) => window.Chart.getChart(node).data.datasets[0].data[1] === 12), "Chart.js data after reopening");
  await until(() => frame.locator("#built-in").evaluate((node) => window.echarts.getInstanceByDom(node)?.getOption().title[0].text === "已更新的内置图表"), "HTMLeditor+ chart after reopening");
  assert.deepEqual(observedErrors, []);

  await page.getByRole("button", { name: "进入编辑", exact: true }).click();
  await until(async () => await status.textContent() === "编辑", "reopened edit mode");
  await heading.dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText("编辑草稿");
  await heading.press("Tab");
  await until(async () => await status.textContent() === "有未保存的更改", "unsaved draft");
  await writeFile(join(vault, fixture), saved.replace("修改后的季度渠道报告", "外部修改"));
  await until(async () => await status.textContent() === "磁盘文件已更新", "external modification detected");
  await page.getByRole("button", { name: "另存编辑副本", exact: true }).click();
  const copy = join(vault, "Chart report - HTMLeditor+ 编辑副本.html");
  await until(async () => (await readFile(copy, "utf8")).includes("编辑草稿"), "conflict copy written");
  assert.match(await readFile(join(vault, fixture), "utf8"), /外部修改/);

  const chooser = page.waitForEvent("filechooser");
  await page.getByLabel("导入 HTML 到 HTMLeditor+", { exact: true }).click();
  const upload = "<!doctype html><html><head></head><body><h1>导入后自动打开</h1></body></html>";
  await (await chooser).setFiles({
    name: "导入样例.htm", mimeType: "text/html", buffer: Buffer.from(upload)
  });
  await page.locator(".workspace-leaf.mod-active").frameLocator('iframe[title="HTML 画布"]')
    .getByRole("heading", { name: "导入后自动打开" }).waitFor({ timeout: 15000 });
  assert.equal(await readFile(join(vault, "导入样例.htm"), "utf8"), upload);
}));

const nestedFixture = "Nested presentation.html";
const localReport = process.env.SIERRA_OBSIDIAN_REPORT_PATH;

async function openInDefaultView(page, name) {
  const file = page.locator(".nav-file-title").filter({ hasText: name.replace(/\.html$/, "") }).first();
  await file.click({ timeout: 8000 });
  return page.frameLocator('iframe[title="HTML 画布"]');
}

async function checkSectionLink(canvas, link, fragment) {
  const encoded = fragment.slice(1);
  const decoded = decodeURIComponent(encoded);
  const target = canvas.locator('[id="' + decoded + '"]');
  await target.waitFor({ state: "attached", timeout: 5000 });
  assert.ok(await target.evaluate(element => element.getBoundingClientRect().top > innerHeight));
  await link.click();
  await until(() => target.evaluate((element, expected) => {
    const rect = element.getBoundingClientRect();
    return window.location.hash === expected && rect.top >= -1 && rect.top < innerHeight;
  }, fragment, { timeout: 400 }), "chapter remains in the canvas and scrolls into view", 2500);
}

test("Obsidian keeps fragment navigation inside the HTML canvas", { timeout: 35_000 }, () => withTestVault(async ({ page, vault }) => {
  const name = "Fragment navigation.html";
  const canvas = await openInDefaultView(page, name);
  await checkSectionLink(canvas, canvas.getByRole("link", { name: "Jump to chapter" }), "#%E7%AB%A0");
  assert.equal(await canvas.locator("html").getAttribute("data-hashchanged"), "#%E7%AB%A0");
  assert.doesNotMatch(await readFile(join(vault, name), "utf8"), /data-hashchanged|Content-Security-Policy/);
}, async (vault) => {
  await writeFile(join(vault, "Fragment navigation.html"), `<!doctype html><html><head></head><body>
    <nav><a href="#%E7%AB%A0">Jump to chapter</a></nav>
    <div style="height: 2400px"></div>
    <section id="章" style="height: 800px">Chapter</section>
    <script>window.addEventListener("hashchange", () => document.documentElement.dataset.hashchanged = location.hash);</script>
  </body></html>`);
}));

const localOutline = process.env.SIERRA_OBSIDIAN_OUTLINE_PATH;
test("Obsidian follows the navigation in a locally supplied HTML document", {
  skip: !localOutline, timeout: 35_000
}, () => withTestVault(async ({ page }) => {
  const canvas = await openInDefaultView(page, "Local outline.html");
  const link = canvas.locator('nav a[href="#ch07"]').first();
  await checkSectionLink(canvas, link, "#ch07");
}, async (vault) => {
  await cp(localOutline, join(vault, "Local outline.html"));
}));

test("Obsidian opens a large embedded presentation inside isolated frames", { timeout: 45_000 }, () => withTestVault(async ({ page }) => {
  const canvas = await openInDefaultView(page, nestedFixture);
  const inner = canvas.frameLocator('iframe[title="Embedded slides"]');
  const slide = inner.getByRole("heading", { name: "First embedded slide" });
  await slide.waitFor({ timeout: 6500 });
  assert.equal(await slide.evaluate(() => {
    try { window.top.document; return true; } catch { return false; }
  }), false);
  assert.equal(await canvas.locator("body").evaluate(() => {
    try { window.parent.document; return true; } catch { return false; }
  }), false);
  assert.equal(await slide.evaluate(() => window.parent.document.querySelector("button").textContent), "Next slide");
  await canvas.getByRole("button", { name: "Next slide", exact: true }).click();
  await inner.getByRole("heading", { name: "Second embedded slide" }).waitFor({ timeout: 6500 });
  await page.getByRole("button", { name: "进入编辑", exact: true }).click();
  await until(async () => await page.locator(".ss-html-status").textContent() === "编辑", "embedded presentation editor handshake");
  await slide.waitFor({ timeout: 6500 });
}, async (vault) => {
  const slides = '<section class="slide"><h1>First embedded slide</h1></section><section class="slide" hidden><h1>Second embedded slide</h1></section>';
  const payload = Buffer.from(slides + "<!--" + "x".repeat(3 * 1024 * 1024) + "-->").toString("base64");
  const html = '<!doctype html><html><head></head><body><button>Next slide</button><script>'
    + 'const frame = document.createElement("iframe"); frame.title="Embedded slides"; frame.hidden=true;'
    + 'frame.onload=()=>{const slides=frame.contentDocument.querySelectorAll(".slide");if(slides.length===2)frame.hidden=false;};'
    + 'frame.srcdoc=atob("' + payload + '"); document.body.append(frame);'
    + 'document.querySelector("button").onclick=()=>{const slides=frame.contentDocument.querySelectorAll(".slide");slides[0].hidden=true;slides[1].hidden=false;};'
    + '</script></body></html>';
  await writeFile(join(vault, nestedFixture), html);
}));

test("Obsidian opens and advances a locally supplied embedded presentation", {
  skip: !localReport, timeout: 50_000
}, () => withTestVault(async ({ page }) => {
  const canvas = await openInDefaultView(page, "Local report.html");
  const body = canvas.locator("body");
  const slideState = () => body.evaluate(() => {
    const current = [...document.querySelectorAll("iframe")].find((frame) => !frame.hidden);
    const slide = current?.contentDocument?.querySelector("section.slide.on");
    const slides = current?.contentDocument?.querySelectorAll("section.slide");
    return slide && slides && slide.innerText.trim() && slide.getBoundingClientRect().height > 0
      ? [...slides].indexOf(slide) + 1 : 0;
  });
  await until(async () => await slideState() === 1, "first report slide is visible");
  await body.evaluate(() => window.Bundle.go(1));
  await until(async () => await slideState() === 2, "second report slide is visible");
  const lastSlide = await body.evaluate(() => window.Bundle.getState().total - 1);
  const lastSectionPage = await body.evaluate(async (_body, index) => {
    await window.Bundle.go(index);
    const state = window.Bundle.getState();
    return state.page === index + 1 ? state.row[1] + 1 : 0;
  }, lastSlide);
  assert.ok(lastSectionPage > 0);
  await until(async () => await slideState() === lastSectionPage, "last report section is visible");
  assert.equal(await body.evaluate(() => {
    try { window.parent.document; return true; } catch { return false; }
  }), false);
}, async (vault) => {
  await cp(localReport, join(vault, "Local report.html"));
}));

test("Obsidian switches the plugin between Chinese and English", { timeout: 45_000 }, () => withTestVault(async ({ page, vault }) => {
  const canvas = await openInDefaultView(page, fixture);
  await canvas.locator("#headline").waitFor({ timeout: 8000 });
  const names = () => page.evaluate((id) => window.app.commands.commands[id + ":open-html"]?.name, pluginId);
  assert.match(await names(), /打开 HTML 文件/);
  const openSettings = async () => {
    await page.evaluate((id) => {
      window.app.setting.open();
      window.app.setting.openTabById(id);
    }, pluginId);
    return until(async () => {
      const pages = page.context().pages();
      return pages.find((candidate) => candidate !== page) || (
        await page.locator(".setting-item").filter({ hasText: /界面语言|Interface language/ }).count() ? page : undefined
      );
    }, "plugin settings surface");
  };
  let settingsPage = await openSettings();
  const field = (label) => settingsPage.locator(".setting-item").filter({ hasText: label }).getByRole("combobox");
  await field("界面语言").selectOption("en", { timeout: 7000 });
  await field("Interface language").waitFor({ timeout: 6000 });
  const stored = () => readFile(join(vault, ".obsidian", "plugins", pluginId, "data.json"), "utf8").then(JSON.parse);
  assert.equal((await stored()).language, "en");
  assert.match(await names(), /Open HTML file/);
  await page.evaluate(() => window.app.setting.close());
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await until(async () => await page.locator(".ss-html-status").textContent() === "Editing", "English editing UI");
  await page.frameLocator('iframe[title="HTML canvas"]').locator("#headline").click();
  await page.getByRole("button", { name: "Styles", exact: true }).click();
  await page.getByLabel("Font size (px)", { exact: true }).fill("28");
  await page.getByRole("button", { name: "Apply typography", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator(".notice").filter({ hasText: "Saved · Chart report.html" }).first().waitFor({ timeout: 6500 });

  settingsPage = await openSettings();
  await field("Interface language").selectOption("zh", { timeout: 7000 });
  await field("界面语言").waitFor({ timeout: 6000 });
  assert.equal((await stored()).language, "zh");
  assert.match(await names(), /打开 HTML 文件/);
  await page.evaluate(() => window.app.setting.close());
  const title = page.frameLocator('iframe[title="HTML 画布"]').locator("#headline");
  await title.click();
  await page.getByRole("button", { name: "样式", exact: true }).click();
  await page.getByLabel("字号（px）", { exact: true }).fill("34");
  await page.getByRole("button", { name: "应用文字样式", exact: true }).click();
  await until(async () => await page.locator(".ss-html-status").textContent() === "有未保存的更改", "unsaved edits before language change");
  const toolbar = page.locator(".ss-html-toolbar");
  await toolbar.getByRole("combobox", { name: "界面语言" }).selectOption("en");
  await toolbar.getByRole("combobox", { name: "Interface language" }).waitFor();
  assert.equal(await page.locator(".ss-html-status").textContent(), "Unsaved changes");
  assert.equal(await page.getByLabel("Font size (px)", { exact: true }).inputValue(), "34");
  assert.equal(await page.frameLocator('iframe[title="HTML canvas"]').locator("#headline").evaluate((element) => element.style.fontSize), "34px");
  assert.equal((await stored()).language, "en");
  await toolbar.getByRole("combobox", { name: "Interface language" }).selectOption("zh");
  await toolbar.getByRole("combobox", { name: "界面语言" }).waitFor();
  assert.equal((await stored()).language, "zh");
  assert.equal(await page.evaluate((id) => window.app.plugins.getPlugin(id).manifest.author, pluginId), "poopoo5194379");
}));

const knowledgeSource = `<!DOCTYPE html><html><head><title>Knowledge fixture</title></head><body>
<a id="target-link" href="./Reference.html?x=1&amp;y=2#part%2Dtwo" data-keep="a&amp;b">Reference chapter</a>
<a id="md-link" href='../Knowledge note.md#Notes'>Note heading</a>
<a href="/Other/Reference.html">Same name elsewhere</a><h2 id="evidence">Evidence</h2>
<p>UniqueKnowledgeBody492</p><script>const NotIndexed865 = 1;</script></body></html>`;
const knowledgeTarget = '<!DOCTYPE html><html><head></head><body><h2 id="part-two">Target heading</h2></body></html>';
const knowledgeNote = "# Start\n\n[[First/Source.html#evidence|HTML evidence]]\n\n# Notes\n";

async function prepareKnowledge(vault) {
  for (const folder of ["First", "Other", "Targets", "Deep"]) await mkdir(join(vault, folder));
  await writeFile(join(vault, "First", "Source.html"), knowledgeSource);
  await writeFile(join(vault, "First", "Reference.html"), knowledgeTarget);
  await writeFile(join(vault, "Other", "Reference.html"), "<h1>Other same-named file</h1>");
  await writeFile(join(vault, "Knowledge note.md"), knowledgeNote);
  await writeFile(join(vault, ".obsidian", "app.json"), JSON.stringify({ alwaysUpdateLinks: true }));
}

async function openVaultFile(page, path) {
  await page.evaluate(async (path) => {
    const { workspace, vault } = window.app;
    await workspace.getLeaf(false).openFile(vault.getFileByPath(path), { active: true });
  }, path);
}

async function renameVaultFile(page, oldPath, path) {
  await page.evaluate(async ({ oldPath, path }) => {
    const app = window.app;
    await app.fileManager.renameFile(app.vault.getAbstractFileByPath(oldPath), path);
  }, { oldPath, path });
}

test("HTML knowledge works without AMC and preserves links through rename and folder move", { timeout: 65_000 },
  () => withTestVault(async ({ page, vault }) => {
    const frame = page.frameLocator('iframe[title="HTML 画布"]:visible');
    await openVaultFile(page, "First/Source.html");
    await page.getByRole("button", { name: "HTML 文件属性", exact: true }).click();
    await page.getByRole("textbox", { name: "标题", exact: true }).fill("Reference knowledge");
    await page.getByRole("textbox", { name: "标签", exact: true }).fill("AI/research, test");
    await page.getByRole("button", { name: "高级 JSON", exact: true }).click();
    await page.getByRole("textbox", { name: "自定义属性（JSON）", exact: true }).fill('{"kind":"research","rating":3}');
    await page.getByRole("button", { name: "保存属性", exact: true }).click();
    await page.getByText("HTML 属性已保存", { exact: true }).first().waitFor();
    const html = await readFile(join(vault, "First", "Source.html"), "utf8");
    assert.equal(html.replace(/\n<script type="application\/json" id="obsidian-frontmatter">[\s\S]*?<\/script>\n/, ""), knowledgeSource);

    await page.getByRole("button", { name: "HTML 章节", exact: true }).click();
    await page.getByRole("searchbox", { name: "查找章节或锚点" }).fill("evidence");
    await page.getByRole("button", { name: "跳转", exact: true }).click();
    await until(() => frame.locator("#evidence").evaluate(() => location.hash === "#evidence"), "jumped to chapter");
    await frame.locator("#target-link").click();
    await until(() => frame.locator("#part-two").evaluate(() => decodeURIComponent(location.hash) === "#part-two", { timeout: 650 }), "HTML to HTML chapter");
    await openVaultFile(page, "Knowledge note.md");
    await page.evaluate(async () => { await window.app.workspace.openLinkText("First/Source.html#evidence", "Knowledge note.md", false); });
    await until(() => frame.locator("#evidence").evaluate(() => location.hash === "#evidence", { timeout: 650 }), "native Markdown to HTML chapter");
    await frame.locator("#md-link").click();
    await until(() => page.evaluate(() => window.app.workspace.getActiveFile()?.name === "Knowledge note.md"
      && window.app.workspace.activeLeaf.getEphemeralState().cursor?.from.line === 4), "HTML to Markdown heading");

    await page.evaluate((id) => { window.app.commands.executeCommandById(id + ":search-html-content"); }, pluginId);
    const search = page.locator(".prompt input");
    await search.fill("#AI UniqueKnowledgeBody492");
    await page.getByText("Reference knowledge", { exact: true }).click();
    await until(() => frame.locator("#evidence").evaluate(() => location.hash === "#evidence", { timeout: 650 }), "search locates HTML chapter");

    const newName = "First/Reference & 中文.html";
    const movedName = "Targets/Reference & 中文.html";
    const encodedName = "Reference%20%26%20%E4%B8%AD%E6%96%87.html";
    const encodedQuery = "?x=1&amp;y=2#part%2Dtwo";
    await renameVaultFile(page, "First/Reference.html", newName);
    await until(async () => (await readFile(join(vault, "First", "Source.html"), "utf8")).includes(`href="./${encodedName}${encodedQuery}"`), "target rename updates HTML");
    await renameVaultFile(page, newName, movedName);
    await until(async () => (await readFile(join(vault, "First", "Source.html"), "utf8")).includes(`href="../Targets/${encodedName}${encodedQuery}"`), "target move updates HTML");
    await renameVaultFile(page, "First", "Deep/First");
    const movedSource = join(vault, "Deep", "First", "Source.html");
    const finalSource = html.replace('./Reference.html?', `../../Targets/${encodedName}?`).replace('../Knowledge note.md', '../../Knowledge%20note.md');
    await until(async () => await readFile(movedSource, "utf8") === finalSource, "source folder move preserves all other bytes");
    const markdown = await readFile(join(vault, "Knowledge note.md"), "utf8");
    const updatedLink = /\[\[([^#]+)#evidence\|HTML evidence\]\]/.exec(markdown)?.[1];
    assert.ok(updatedLink);
    assert.equal(await page.evaluate((link) => window.app.metadataCache.getFirstLinkpathDest(link, "Knowledge note.md")?.path, updatedLink),
      "Deep/First/Source.html");
    await openVaultFile(page, "Deep/First/Source.html");
    await frame.locator("#target-link").click();
    await until(() => frame.locator("#part-two").evaluate(() => decodeURIComponent(location.hash) === "#part-two", { timeout: 650 }), "rewritten link still opens chapter");
    await writeFile(movedSource, finalSource.replace("UniqueKnowledgeBody492", "ExternallyWritten744"));
    await until(() => page.evaluate(async (id) => {
      const index = window.app.plugins.getPlugin(id).knowledge;
      await index.whenReady();
      return index.search("ExternallyWritten744").some((result) => result.file.path === "Deep/First/Source.html");
    }, pluginId), "external write updates the HTML search index");
    await page.evaluate(async (id) => {
      await window.app.plugins.disablePluginAndSave(id);
      await window.app.plugins.enablePluginAndSave(id);
    }, pluginId);
    await until(() => page.evaluate(async (id) => {
      const index = window.app.plugins.getPlugin(id).knowledge;
      await index.whenReady();
      return index.search("#AI ExternallyWritten744").some((result) => result.file.path === "Deep/First/Source.html");
    }, pluginId), "reenabling the plugin rebuilds search from HTML");
    assert.equal(await readFile(movedSource, "utf8"), finalSource.replace("UniqueKnowledgeBody492", "ExternallyWritten744"));
  }, prepareKnowledge));

const amcAssets = process.env.HTML_EDITOR_PLUS_TEST_AMC;

test("Markdown embeds a chapter, a card and a chart and follows vault changes", { timeout: 55_000 },
  () => withTestVault(async ({ page }) => {
    const report = "Reports/行业 研究.html";
    await openVaultFile(page, report);
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true, value: (text) => { window.copiedEmbed = text; return Promise.resolve(); }
      });
    });
    await page.getByRole("button", { name: "HTML 章节", exact: true }).click();
    await page.getByRole("searchbox", { name: "查找章节或锚点" }).fill("card-01");
    await page.getByRole("button", { name: "复制 Markdown 嵌入块", exact: true }).click();
    assert.equal(await page.evaluate(() => window.copiedEmbed),
      "```html-editor-embed\n/Reports/行业 研究.html#card-01|600x400\n```");
    await page.keyboard.press("Escape");

    const note = "Notes/引用.md";
    const open = async (mode) => page.evaluate(async ({ path, mode }) => {
      await window.app.workspace.getLeaf(false).setViewState({
        type: "markdown", active: true, state: { file: path, mode, source: false }
      });
    }, { path: note, mode });
    await open("preview");
    const preview = page.locator(".markdown-preview-view:visible");
    const chapter = preview.frameLocator('iframe[title$="#chapter-01"]');
    const card = preview.frameLocator('iframe[title$="#card-01"]');
    const chart = preview.frameLocator('iframe[title$="#chart-01"]');
    await chapter.getByText("第一章正文").waitFor();
    assert.equal(await chapter.getByText("不在嵌入中的下一章").count(), 0);
    await card.getByText("第一版卡片").waitFor();
    assert.equal(await preview.locator('iframe[title$="#card-01"]').getAttribute("sandbox"), "");
    assert.equal(await preview.locator('iframe[title$="#card-01"]').evaluate((frame) => frame.clientHeight), 260);
    assert.equal(await card.locator("#card-01").evaluate((element) => getComputedStyle(element).color), "rgb(0, 128, 128)");
    await preview.locator('iframe[title$="#chart-01"]').scrollIntoViewIfNeeded();
    await until(() => chart.locator("#chart-01").evaluate((element) =>
      window.echarts?.getInstanceByDom(element)?.getOption().series[0].data[0]?.value === 12), "embedded ECharts renders its original data");
    assert.equal(await chart.locator("body").evaluate(() => {
      try { return window.parent.document != null; } catch { return false; }
    }), false);
    assert.equal(await chart.locator("#chart-01").evaluate(() => window.reportScriptRan), undefined);

    await page.evaluate(async (file) => {
      const { vault } = window.app;
      await vault.process(vault.getFileByPath(file), (source) =>
        source.replace("第一版卡片", "第二版卡片").replace("[12,18]", "[25,18]"));
    }, report);
    await card.getByText("第二版卡片").waitFor();
    await until(() => chart.locator("#chart-01").evaluate((element) =>
      window.echarts?.getInstanceByDom(element)?.getOption().series[0].data[0]?.value === 25, { timeout: 650 }),
      "chart data refreshes from the source");
    await page.evaluate(async () => {
      const { vault } = window.app;
      await vault.modify(vault.getFileByPath("Reports/theme.css"), ".report { color: purple; }");
    });
    await until(() => card.locator("#card-01").evaluate((element) => getComputedStyle(element).color === "rgb(128, 0, 128)", { timeout: 650 }),
      "changes to a local stylesheet refresh the embed");

    await open("source");
    const live = page.locator(".markdown-source-view.is-live-preview:visible");
    await live.frameLocator('iframe[title$="#card-01"]').getByText("第二版卡片").waitFor();
    await open("preview");
    await preview.locator(".ss-html-embed").filter({ has: page.locator('iframe[title$="#card-01"]') })
      .getByRole("button", { name: "打开 HTML 原文", exact: true }).click();
    const source = page.frameLocator('iframe[title="HTML 画布"]').locator("#card-01");
    await until(() => source.evaluate(() => location.hash === "#card-01", { timeout: 650 }), "opens the original fragment");
    await open("preview");
    await page.evaluate(async (file) => {
      const { vault } = window.app;
      await vault.process(vault.getFileByPath(file), (source) => source.replace('id="card-01"', 'id="card-new"'));
    }, report);
    await preview.getByText("原文中找不到这个锚点。", { exact: true }).waitFor();
    await preview.locator(".ss-html-embed").filter({ hasText: "原文中找不到这个锚点。" })
      .getByRole("button", { name: "打开 HTML 原文", exact: true }).click();
    await until(() => page.evaluate(() => window.app.workspace.getActiveFile()?.path === "Reports/行业 研究.html"), "opens source HTML");
  }, async (vault) => {
    await mkdir(join(vault, "Reports"));
    await mkdir(join(vault, "Notes"));
    await writeFile(join(vault, "Reports", "theme.css"), ".report { color: teal; }");
    await writeFile(join(vault, "Reports", "行业 研究.html"), `<!doctype html><html><head><link rel="stylesheet" href="theme.css"></head>
      <body><article class="report"><h2 id="chapter-01">第一章</h2><p>第一章正文</p>
      <h2>不在嵌入中的下一章</h2><div id="card-01">第一版卡片</div>
      <div id="chart-01" style="width: 100%; height: 220px" data-hs-chart="echarts-bar"
        data-hs-chart-data='{"type":"bar","xAxis":["甲","乙"],"series":[{"name":"访问","data":[12,18]}],"title":"使用量"}'></div>
      <script>window.reportScriptRan = true</script></article></body></html>`);
    const blocks = ["chapter-01", "card-01", "chart-01"].map((id) =>
      "```html-editor-embed\n/Reports/行业 研究.html#" + id + "|480x260\n```");
    await writeFile(join(vault, "Notes", "引用.md"), "# 行业观察\n\n" + blocks.join("\n\n"));
  }));

test("reader finds visible text across inline tags and copies a linked Markdown selection", { timeout: 60_000 },
  () => withTestVault(async ({ page, vault }) => {
    const path = "Research report.html";
    await openVaultFile(page, path);
    const view = page.locator(".ss-html-editor");
    const frame = page.frameLocator('iframe[title="HTML 画布"]');
    const search = view.getByRole("searchbox", { name: "在当前 HTML 中查找" });
    const count = view.locator(".ss-html-find [role=status]");
    await frame.locator("#first").click();
    await page.keyboard.press("Control+f");
    await search.waitFor();
    await search.fill("复购率");
    await until(async () => await count.textContent() === "1 / 2", "visible matches only");
    assert.equal(await frame.locator("body").evaluate(() => CSS.highlights.get("he-find").size), 2);
    await search.press("Enter");
    await until(async () => await count.textContent() === "2 / 2", "next match");
    await until(() => frame.locator("#second").evaluate(el => el.getBoundingClientRect().top < innerHeight), "scroll to second match");
    await search.press("Shift+Enter");
    await until(async () => await count.textContent() === "1 / 2", "previous match");
    await search.fill("无结果");
    await until(async () => await count.textContent() === "无匹配", "empty results");
    await search.press("Escape");
    assert.equal(await search.isVisible(), false);
    await until(() => frame.locator("body").evaluate(() => !CSS.highlights.has("he-find")), "clears highlights");
    await view.getByRole("button", { name: "全屏阅读", exact: true }).click();
    await view.getByRole("button", { name: "退出全屏" }).waitFor();
    await view.getByRole("button", { name: "在当前 HTML 中查找", exact: true }).last().click();
    await search.fill("复购率");
    await until(async () => await count.textContent() === "1 / 2", "fullscreen results");
    await view.getByRole("button", { name: "上一个匹配" }).click();
    await until(async () => await count.textContent() === "2 / 2", "wrap around");
    await view.getByRole("button", { name: "关闭查找" }).click();
    await view.getByRole("button", { name: "退出全屏" }).click();
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true, value: async (value) => { window.readerClipboard = value; }
      });
    });
    await frame.locator("#second").evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    await view.getByRole("button", { name: "复制纯文本" }).click();
    assert.equal(await page.evaluate(() => window.readerClipboard), "复购率升至 35%");
    await view.getByRole("button", { name: "复制为 Markdown" }).click();
    const copied = await page.evaluate(() => window.readerClipboard);
    assert.match(copied, /复\*\*购率\*\*升至 35%/);
    assert.match(copied, /#results/);
    assert.equal(await readFile(join(vault, path), "utf8"), readerReport);
    await page.evaluate(async (text) => { await window.app.vault.create("Notes.md", text); }, copied);
    await page.evaluate(async () => {
      await window.app.workspace.getLeaf(false).setViewState({
        type: "markdown", active: true, state: { file: "Notes.md", mode: "preview" }
      });
    });
    await page.locator(".markdown-preview-view:visible a.internal-link").click();
    await until(() => frame.locator("#results").evaluate(() => location.hash === "#results", { timeout: 700 }), "source chapter");
  }, async (vault) => {
    await writeFile(join(vault, "Research report.html"), readerReport);
  }));

const readerReport = `<!doctype html><html><body>
  <h2>概况</h2><p id="first">复<strong>购</strong>率</p>
  <p hidden>复购率</p><script>window.hiddenText="复购率"</script>
  <div style="height:1800px"></div>
  <h2 id="results">结论</h2><p id="second">复<strong>购率</strong>升至 35%</p>
  <div style="height:1600px"></div></body></html>`;

test("HTML reading fills the pane and switches fullscreen without replacing the document", { timeout: 45_000 },
  () => withTestVault(async ({ page }) => {
    await page.evaluate(() => { window.app.workspace.leftSplit.collapse(); window.app.workspace.rightSplit.collapse(); });
    await page.setViewportSize({ width: 900, height: 720 });
    await openVaultFile(page, "First/Source.html");
    const workbench = page.locator(".ss-html-editor");
    const canvas = workbench.locator(".ss-html-canvas");
    const fullscreen = workbench.getByRole("button", { name: "全屏阅读", exact: true });
    const exit = workbench.getByRole("button", { name: "退出全屏", exact: true });
    const frame = page.frameLocator('iframe[title="HTML 画布"]');
    const body = frame.locator("body");
    await body.waitFor();
    assert.equal(await workbench.locator(".ss-html-footer").isVisible(), false);
    assert.equal(await canvas.evaluate((element) => {
      const style = getComputedStyle(element);
      return style.borderWidth === "0px" && style.margin === "0px" && element.clientWidth === element.parentElement.clientWidth;
    }), true);
    assert.equal(await workbench.evaluate((element) => element.scrollHeight === element.clientHeight), true);

    await body.evaluate((element) => {
      element.dataset.fullscreenTest = "same-document";
      window.scrollTo(0, 620);
    });
    assert.equal(await body.evaluate(() => window.scrollY), 620);
    await fullscreen.press("Enter");
    await until(() => canvas.evaluate((element) => document.fullscreenElement === element), "enters desktop fullscreen");
    await exit.waitFor();
    assert.equal(await exit.evaluate((button) => button === document.activeElement), true);
    assert.equal(await canvas.evaluate((element) => element.clientWidth === window.innerWidth && element.clientHeight === window.innerHeight), true);
    assert.equal(await body.evaluate(() => window.scrollY), 620);
    assert.equal(await body.getAttribute("data-fullscreen-test"), "same-document");
    await frame.locator("#jump-evidence").click();
    await until(() => frame.locator("#evidence").evaluate(() => location.hash === "#evidence"), "same-file chapter navigation in fullscreen");
    assert.equal(await canvas.evaluate((element) => document.fullscreenElement === element), true);
    await exit.click();
    await until(() => fullscreen.evaluate((button) => document.fullscreenElement === null && document.activeElement === button), "exit and restore keyboard focus");
    assert.equal(await body.getAttribute("data-fullscreen-test"), "same-document");

    await fullscreen.click();
    await exit.waitFor();
    await frame.locator("#target-link").click();
    await until(() => page.evaluate(() => document.fullscreenElement === null &&
      window.app.workspace.getActiveFile()?.path === "First/Reference.html"), "cross-file navigation returns to the workspace");
    await until(() => frame.locator("#part-two").evaluate(() => decodeURIComponent(location.hash) === "#part-two", { timeout: 700 }),
      "cross-file link lands on the target chapter");
  }, async (vault) => {
    await prepareKnowledge(vault);
    await writeFile(join(vault, "First", "Source.html"), knowledgeSource.replace('<h2 id="evidence">',
      '<a id="jump-evidence" href="#evidence">Jump</a><div style="height: 2000px"></div><h2 id="evidence">')
      .replace("</body>", '<div style="height: 1200px"></div></body>'));
  }));

test("knowledge sidebar searches and links HTML and Markdown without AMC", { timeout: 35_000 },
  () => withTestVault(async ({ page }) => {
    const sidebar = page.locator(".ss-html-knowledge");
    await openVaultFile(page, "First/Source.html");
    await page.evaluate((id) => window.app.commands.executeCommandById(id + ":open-knowledge"), pluginId);
    await sidebar.getByRole("searchbox").fill("CrossFormat492");
    await sidebar.getByRole("button", { name: /Knowledge fixture.*Evidence/ }).waitFor();
    await sidebar.getByRole("button", { name: /Knowledge note.*Notes/ }).waitFor();
    await sidebar.getByRole("combobox").selectOption("markdown");
    assert.equal(await sidebar.getByRole("button", { name: /Knowledge fixture/ }).count(), 0);
    await sidebar.getByRole("button", { name: /Knowledge note.*Notes/ }).click();
    await until(() => page.evaluate(() => window.app.workspace.getActiveFile()?.name === "Knowledge note.md"
      && window.app.workspace.activeLeaf.getEphemeralState().cursor?.from.line === 8), "open Markdown at matching heading");
    await sidebar.getByRole("combobox").selectOption("all");
    await sidebar.getByRole("button", { name: "标签", exact: true }).click();
    await sidebar.getByRole("button", { name: "#shared 2", exact: true }).click();
    assert.equal(await sidebar.getByRole("searchbox").inputValue(), "#shared");
    await sidebar.getByRole("button", { name: /Knowledge fixture/ }).waitFor();
    await sidebar.getByRole("button", { name: /Knowledge note/ }).waitFor();
    await sidebar.getByRole("button", { name: "链接", exact: true }).click();
    await sidebar.getByRole("heading", { name: "反向链接" }).waitFor();
    await sidebar.getByRole("button", { name: /Source First\/Source\.html$/, exact: true }).waitFor();
    await sidebar.getByRole("button", { name: /Source First\/Source\.html#evidence/ }).click();
    await until(() => page.frameLocator('iframe[title="HTML 画布"]:visible').locator("#evidence")
      .evaluate(() => location.hash === "#evidence", { timeout: 600 }), "open HTML from a Markdown outgoing link");
    await sidebar.getByRole("button", { name: /Knowledge note Knowledge note\.md#Notes/ }).click();
    await until(() => page.evaluate(() => window.app.workspace.getActiveFile()?.name === "Knowledge note.md"
      && window.app.workspace.activeLeaf.getEphemeralState().cursor?.from.line === 8), "open Markdown from an HTML outgoing link");
    await sidebar.getByRole("button", { name: "查看图谱" }).click();
    const graph = page.locator(".ss-html-knowledge-graph");
    await graph.locator(".ss-html-graph-current").getByText("Knowledge note.md", { exact: true }).waitFor();
    await graph.locator(".ss-html-graph-inbound").getByRole("button", { name: /First\/Source\.html/ }).click();
    await graph.locator(".ss-html-graph-current").getByText("First/Source.html", { exact: true }).waitFor();
    await graph.locator(".ss-html-graph-outbound").getByRole("button", { name: /First\/Reference\.html/ }).waitFor();
    await graph.getByRole("button", { name: "打开文件", exact: true }).click();
    await page.frameLocator('iframe[title="HTML 画布"]:visible').locator("#evidence").waitFor();
  }, async (vault) => {
    await prepareKnowledge(vault);
    await writeFile(join(vault, "First", "Source.html"), knowledgeSource.replace("</head>",
      '<script id="obsidian-frontmatter" type="application/json">{"tags":["shared/html"],"topic":"shared-key"}</script></head>')
      .replace("UniqueKnowledgeBody492", "CrossFormat492"));
    await writeFile(join(vault, "Knowledge note.md"), "---\ntags: [shared/notes]\ntopic: shared-key\n---\n" + knowledgeNote + "\nCrossFormat492\n");
  }));

test("native HTML Bases view edits embedded properties without AMC", { timeout: 35_000 },
  () => withTestVault(async ({ page, vault }) => {
    await page.evaluate((id) => window.app.commands.executeCommandById(id + ":create-html-library"), pluginId);
    const bases = page.locator(".ss-html-bases-view");
    const card = bases.locator(".ss-html-bases-entry").filter({ hasText: "First/Source.html" });
    await card.getByText("research", { exact: true }).waitFor();
    await card.getByRole("button", { name: "编辑属性", exact: true }).click();
    await page.getByRole("textbox", { name: "标题", exact: true }).fill("Published library entry");
    await page.getByRole("button", { name: "保存属性", exact: true }).click();
    await page.getByText("HTML 属性已保存", { exact: true }).first().waitFor();
    await card.getByRole("button", { name: "Published library entry" }).waitFor();
    const html = await readFile(join(vault, "First", "Source.html"), "utf8");
    assert.match(html, /"title":\s*"Published library entry"/);
    assert.equal(html.replace(/<script[^>]*id="obsidian-frontmatter"[^>]*>[\s\S]*?<\/script>\s*/, ""), knowledgeSource);
    assert.equal(await bases.locator(".ss-html-bases-entry").count(), 4);
    assert.equal(await bases.getByText("Knowledge note.md", { exact: true }).count(), 0);
    await card.getByRole("button", { name: "Published library entry" }).click();
    await page.frameLocator('iframe[title="HTML 画布"]:visible').locator("#evidence").waitFor();
  }, async (vault) => {
    await prepareKnowledge(vault);
    await writeFile(join(vault, "First", "Source.html"), knowledgeSource.replace("</head>",
      '<script id="obsidian-frontmatter" type="application/json">{"kind":"research"}</script></head>'));
  }));

test("phone emulation opens HTML and saves edits without Node or Electron", { timeout: 60_000 },
  () => withTestVault(async ({ page, vault }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.app.emulateMobile(true));
    await until(() => page.evaluate(() => document.body.classList.contains("is-mobile")
      && window.app?.workspace?.layoutReady), "mobile layout");
    await openVaultFile(page, fixture);
    const toolbar = page.locator(".ss-html-toolbar");
    const frame = page.frameLocator('iframe[title="HTML 画布"]');
    await frame.locator("#echart canvas").first().waitFor();
    await frame.locator("#plotly svg.main-svg").first().waitFor();
    assert.ok(await toolbar.evaluate((node) => node.scrollWidth <= node.clientWidth));
    await toolbar.getByRole("button", { name: "在当前 HTML 中查找" }).click();
    const search = page.getByRole("searchbox", { name: "在当前 HTML 中查找" });
    await search.fill("季度渠道报告");
    const bar = page.locator(".ss-html-find");
    await until(async () => await bar.locator("[role=status]").textContent() === "1 / 1", "phone search");
    assert.ok(await bar.evaluate(node => node.scrollWidth <= node.clientWidth));
    await bar.getByRole("button", { name: "关闭查找" }).click();
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", {
        configurable: true, value: async (value) => { window.readerClipboard = value; }
      });
    });
    await frame.locator("#headline").evaluate(el => window.getSelection().selectAllChildren(el));
    await page.getByRole("button", { name: "复制为 Markdown" }).click();
    assert.match(await page.evaluate(() => window.readerClipboard), /季度渠道报告/);
    await frame.locator("body").evaluate(() => window.getSelection().removeAllRanges());
    await frame.locator("#check").click();
    assert.equal(await frame.locator("#check").textContent(), "交互正常");
    await page.getByRole("button", { name: "进入编辑", exact: true }).click();
    await until(async () => await page.locator(".ss-html-status").textContent() === "编辑", "phone editing");
    assert.ok(await toolbar.evaluate((node) => node.scrollWidth <= node.clientWidth));
    await frame.locator("#headline").dblclick();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("移动端测试");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await until(async () => (await readFile(join(vault, fixture), "utf8")).includes("移动端测试"), "saved from phone layout");
  }, async (vault) => {
    // Desktop emulation changes the UI but still exposes Node to plugin code.
    const dir = join(vault, ".obsidian", "plugins", pluginId);
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    assert.equal(manifest.isDesktopOnly, false);
    const path = join(dir, "main.js");
    const bundle = await readFile(path, "utf8");
    assert.ok(Buffer.byteLength(bundle) <= 5_000_000);
    await writeFile(path, `(function(require, Buffer, process) {
      ${bundle}
    })((id) => {
      if (id !== "obsidian") throw new Error("Unsupported mobile dependency " + id);
      return require(id);
    }, undefined, undefined);`);
  }));

test("Obsidian workbench keeps canvas controls available in wide and compact panes", { timeout: 35_000 },
  () => withTestVault(async ({ page }) => {
    await page.evaluate(() => { window.app.workspace.leftSplit.collapse(); window.app.workspace.rightSplit.collapse(); });
    await page.setViewportSize({ width: 1450, height: 900 });
    await openVaultFile(page, fixture);
    const workbench = page.locator(".ss-html-editor");
    const canvas = workbench.locator(".ss-html-canvas");
    const inspector = workbench.locator(".ss-html-inspector");
    const save = workbench.getByRole("button", { name: "保存", exact: true });
    assert.equal(await save.isVisible(), false);
    await workbench.getByRole("button", { name: "进入编辑", exact: true }).click();
    await inspector.waitFor();
    assert.equal(await save.isVisible(), true);
    const wide = await canvas.boundingBox();
    assert.ok((await inspector.boundingBox()).x > wide.x);
    await workbench.getByRole("button", { name: "收起元素属性", exact: true }).click();
    assert.equal(await inspector.isVisible(), false);
    assert.ok((await canvas.boundingBox()).width > wide.width);
    await workbench.getByRole("button", { name: "展开元素属性", exact: true }).click();
    await page.setViewportSize({ width: 650, height: 850 });
    const narrowCanvas = await canvas.boundingBox();
    const narrowInspector = await inspector.boundingBox();
    assert.ok(narrowInspector.y >= narrowCanvas.y + narrowCanvas.height);
    assert.ok(await workbench.locator(".ss-html-toolbar").evaluate((toolbar) => toolbar.scrollWidth <= toolbar.clientWidth));
    assert.equal(await workbench.getByRole("button", { name: "HTML 文件属性", exact: true }).isVisible(), true);
    assert.equal(await save.isVisible(), true);
    const frame = page.frameLocator('iframe[title="HTML 画布"]');
    await frame.locator("#data-table strong").click();
    await workbench.getByRole("button", { name: "编辑表格数据", exact: true }).click();
    const header = page.locator(".ss-html-grid-heading th").first();
    assert.equal(await header.evaluate((element) => getComputedStyle(element).position), "sticky");
    await page.getByRole("button", { name: "取消", exact: true }).click();
  }));

test("HTML knowledge projects only properties through optional AMC", { timeout: 45_000, skip: !amcAssets },
  () => withTestVault(async ({ page, vault }) => {
    await page.evaluate(async () => { await window.app.plugins.enablePluginAndSave("advanced-metadata-cache"); });
    const source = () => readFile(join(vault, "First", "Source.html"), "utf8");
    await until(() => page.evaluate(() => !!window.app.plugins.getPlugin("advanced-metadata-cache")), "AMC loaded");
    assert.equal(await page.evaluate(() => !!window.app.metadataCache.getCache("First/Source.html")?.frontmatter), false);
    await page.evaluate(async (id) => { await window.app.plugins.getPlugin(id).changeKnowledgeSettings("useBasesProperties", true); }, pluginId);
    await until(() => page.evaluate(() => window.app.metadataCache.getCache("First/Source.html")?.frontmatter?.kind === "research"), "HTML property cache");
    assert.deepEqual(await page.evaluate(() => Object.keys(window.app.metadataCache.getCache("First/Source.html"))), ["frontmatter"]);
    const basesSource = `filters:\n  and:\n    - note.kind == "research"\nformulas:\n  kindText: 'if(note.kind, note.kind, "none")'\nviews:\n  - type: table\n    name: HTML\n    order:\n      - file.name\n      - formula.kindText\n`;
    await page.evaluate(async (source) => { await window.app.vault.create("Properties.base", source); }, basesSource);
    await openVaultFile(page, "Properties.base");
    await until(() => page.locator(".bases-table-cell:visible").filter({ hasText: "Source.html" }).count(), "Bases property filter includes HTML");
    assert.deepEqual(await page.locator(".bases-table-cell:visible").allTextContents(), ["Source.html", "research"]);
    await renameVaultFile(page, "First/Reference.html", "First/Renamed.html");
    await until(async () => (await source()).includes('href="./Renamed.html?x=1&amp;y=2#part%2Dtwo"'), "normal rename with AMC enabled");
    assert.doesNotMatch(await source(), /href=["']\[\]\(/);
    await page.evaluate(async () => { await window.app.plugins.disablePluginAndSave("advanced-metadata-cache"); });
    await until(() => page.evaluate(() => !window.app.metadataCache.getCache("First/Source.html")?.frontmatter), "AMC cache removed");
    await openVaultFile(page, "First/Source.html");
    await page.getByRole("button", { name: "HTML 文件属性", exact: true }).click();
    await page.getByRole("button", { name: "高级 JSON", exact: true }).click();
    assert.match(await page.getByRole("textbox", { name: "自定义属性（JSON）" }).inputValue(), /"kind": "research"/);
  }, async (vault) => {
    await prepareKnowledge(vault);
    const amc = join(vault, ".obsidian", "plugins", "advanced-metadata-cache");
    await mkdir(amc);
    for (const name of ["main.js", "manifest.json"]) await cp(join(amcAssets, name), join(amc, name));
    await writeFile(join(vault, "First", "Source.html"), knowledgeSource.replace("</head>",
      '<script id="obsidian-frontmatter" type="application/json">{"kind":"research"}</script></head>'));
  }));

test("release lifecycle keeps base href, local resources, and navigation aligned after queued moves", { timeout: 50_000 },
  () => withTestVault(async ({ page, vault }) => {
    await openVaultFile(page, "First/Complex.html");
    const frame = page.frameLocator('iframe[title="HTML 画布"]:visible');
    const assertAssets = async () => {
      await until(() => frame.locator("#local-image").evaluate((image) => {
        const heading = getComputedStyle(document.querySelector("h1"));
        return image.naturalWidth === 9 && image.currentSrc.startsWith("data:image/svg+xml") && globalThis.fixtureAsset === "loaded"
          && heading.color === "rgb(12, 48, 81)" && heading.backgroundImage.includes("data:image/svg+xml");
      }), "image, stylesheet, CSS image and script loaded");
    };
    await assertAssets();
    await page.evaluate(async (id) => {
      const { vault, fileManager } = window.app;
      const target = vault.getFileByPath("First/Reference.html");
      await fileManager.renameFile(target, "First/R1.html");
      await fileManager.renameFile(target, "First/R2.html");
      await fileManager.renameFile(target, "Targets/R2.html");
      await fileManager.renameFile(target, "Other/R2.html");
      await fileManager.renameFile(vault.getFolderByPath("First"), "Deep/First");
      await fileManager.renameFile(vault.getFileByPath("Deep/First/Complex.html"), "Targets/Complex.html");
      await window.app.plugins.getPlugin(id).knowledge.whenReady();
    }, pluginId);
    await until(async () => (await readFile(join(vault, "Targets", "Complex.html"), "utf8")).includes('href="../../../Other/R2.html#part-two"'), "the final href uses the final paths");
    assert.match(await readFile(join(vault, "Targets", "Complex.html"), "utf8"), /<base href="\.\.\/Deep\/First\/assets\/"/);
    await openVaultFile(page, "Targets/Complex.html");
    await assertAssets();
    await frame.locator("#local-target").click();
    await until(() => frame.locator("#part-two").evaluate(() => location.hash === "#part-two", { timeout: 500 }), "navigation resolves against the moved base");
  }, async (vault) => {
    await prepareKnowledge(vault);
    const assets = join(vault, "First", "assets");
    await mkdir(assets);
    await writeFile(join(assets, "art.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>');
    await writeFile(join(assets, "page.css"), 'h1 { color: rgb(12, 48, 81); background-image: url("art.svg"); }');
    await writeFile(join(assets, "page.js"), 'globalThis.fixtureAsset = "loaded";');
    await writeFile(join(vault, "First", "Complex.html"), '<!doctype html><html><head><base href="./assets/">'
      + '<link rel="stylesheet" href="page.css"><script src="page.js"></script></head><body><h1>Assets</h1>'
      + '<img id="local-image" src="art.svg" srcset="art.svg 1x"><a id="local-target" href="../Reference.html#part-two">Target</a></body></html>');
  }));

test("release editor inserts actual chapter hrefs and edits typed HTML properties", { timeout: 65_000 },
  () => withTestVault(async ({ page, vault }) => {
    await openVaultFile(page, "First/Source.html");
    await page.getByRole("button", { name: "HTML 文件属性", exact: true }).click();
    const modal = page.locator(".ss-html-properties-modal");
    const add = async (key, type, value) => {
      await modal.getByRole("button", { name: "添加属性" }).click();
      const row = modal.locator(".ss-html-property-row").last();
      await row.getByRole("textbox", { name: "属性名", exact: true }).fill(key);
      await row.getByRole("combobox", { name: "属性类型", exact: true }).selectOption(type);
      const field = row.getByLabel("属性值", { exact: true });
      if (type === "boolean") await field.check();
      else await field.fill(value);
    };
    await add("status", "text", "draft");
    await add("rating", "number", "3.5");
    await add("reviewed", "boolean", true);
    await add("reviewDate", "date", "2026-12-03");
    await add("topics", "list", "中文\nHTML");
    await modal.getByRole("button", { name: "高级 JSON" }).click();
    const json = modal.getByRole("textbox", { name: "自定义属性（JSON）" });
    assert.deepEqual(JSON.parse(await json.inputValue()), { status: "draft", rating: 3.5, reviewed: true,
      reviewDate: "2026-12-03", topics: ["中文", "HTML"] });
    await json.fill(JSON.stringify({ ...JSON.parse(await json.inputValue()), legacy: { nested: true } }));
    await modal.getByRole("button", { name: "返回可视化编辑" }).click();
    await modal.getByText("在高级 JSON 中编辑", { exact: true }).waitFor();
    await modal.getByRole("button", { name: "保存属性", exact: true }).click();
    await page.getByText("HTML 属性已保存", { exact: true }).first().waitFor();

    await page.getByRole("button", { name: "进入编辑", exact: true }).click();
    const frame = page.frameLocator('iframe[title="HTML 画布"]:visible');
    const insert = async (selector, target, chapter) => {
      const paragraph = frame.locator(selector);
      await paragraph.click();
      await paragraph.evaluate((element) => {
        const range = document.createRange(); range.selectNodeContents(element);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      });
      await page.getByRole("button", { name: "插入内部链接", exact: true }).click();
      await page.locator(".prompt input").fill(target);
      await page.getByText(target, { exact: true }).click();
      await page.getByText(chapter, { exact: true }).click();
      await paragraph.locator("a").waitFor();
      return paragraph.locator("a");
    };
    const htmlLink = await insert("#add-html", "First/Reference.html", "生成章节");
    assert.equal(await htmlLink.getAttribute("href"), "Reference.html#he-section-%E7%94%9F%E6%88%90%E7%AB%A0%E8%8A%82");
    assert.equal(await htmlLink.locator("em").textContent(), "式");
    const noteLink = await insert("#add-note", "Knowledge note.md", "复盘说明");
    const noteHref = "../Knowledge%20note.md#" + encodeURIComponent("复盘说明");
    assert.equal(await noteLink.getAttribute("href"), noteHref);
    await page.getByRole("button", { name: "撤销", exact: true }).click();
    await until(() => frame.locator("#add-note").evaluate((paragraph) => !paragraph.querySelector("a"), { timeout: 500 }), "undo removes the inserted link");
    await page.getByRole("button", { name: "重做", exact: true }).click();
    assert.equal(await frame.locator("#add-note a").getAttribute("href"), noteHref);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await until(async () => (await readFile(join(vault, "First", "Source.html"), "utf8")).includes(`href="${noteHref}"`), "link and properties persisted");
    assert.match(await readFile(join(vault, "First", "Reference.html"), "utf8"), /<h2 id="he-section-生成章节">/);
    const saved = await readFile(join(vault, "First", "Source.html"), "utf8");
    assert.match(saved, /"reviewDate": "2026-12-03"/);
    assert.match(saved, /"nested": true/);
    await page.getByRole("button", { name: "返回阅读", exact: true }).click();
    await frame.locator("#add-html a").click();
    await until(() => frame.locator('[id="he-section-生成章节"]').evaluate(() => decodeURIComponent(location.hash) === "#he-section-生成章节", { timeout: 500 }), "inserted HTML link opens the target chapter");
    await openVaultFile(page, "First/Source.html");
    await frame.locator("#add-note a").click();
    await until(() => page.evaluate(() => window.app.workspace.getActiveFile()?.name === "Knowledge note.md"
      && window.app.workspace.activeLeaf.getEphemeralState().cursor?.from.line === 4), "inserted Markdown link opens the target heading");
  }, async (vault) => {
    await prepareKnowledge(vault);
    await writeFile(join(vault, "First", "Source.html"), '<!doctype html><html><head></head><body><p id="add-html">格<em>式</em>文字</p><p id="add-note">另一个链接</p></body></html>');
    await writeFile(join(vault, "First", "Reference.html"), '<!doctype html><html><head></head><body><h2>生成章节</h2></body></html>');
    await writeFile(join(vault, "Knowledge note.md"), knowledgeNote.replace("# Notes", "# 复盘说明"));
  }));

const longCourse = '<!DOCTYPE html><html><head><title>长文验收教材</title></head><body><h1>完整课程</h1>'
  + Array.from({ length: 360 }, (_, index) => `<section><h2>练习</h2><p>${index === 359 ? "课末<strong>连续</strong>文本" : "教材段落"}`
    + ("用于检查长篇教材滚动和索引的合成文字。".repeat(49)) + "</p></section>").join("") + "</body></html>";

test("release search locates inline Chinese at the far end of a long HTML course", { timeout: 45_000 },
  (t) => withTestVault(async ({ page }) => {
    const start = Date.now();
    await page.evaluate((id) => { window.app.commands.executeCommandById(id + ":search-html-content"); }, pluginId);
    await page.locator(".prompt input").fill("课末连续文本");
    await page.getByText("长文验收教材", { exact: true }).click();
    const frame = page.frameLocator('iframe[title="HTML 画布"]:visible');
    await until(() => frame.locator('[id="he-section-练习-360"]').evaluate(() => decodeURIComponent(location.hash) === "#he-section-练习-360", { timeout: 1200 }), "found the final duplicate-title chapter");
    assert.ok(await frame.locator('h2[id="he-section-练习-360"]').evaluate((heading) => heading.getBoundingClientRect().top < innerHeight));
    t.diagnostic(`360 chapters; ${Buffer.byteLength(longCourse)} source bytes; search and navigation ${Date.now() - start} ms`);
    const view = page.locator(".ss-html-editor");
    await view.getByRole("button", { name: "在当前 HTML 中查找", exact: true }).click();
    const search = view.getByRole("searchbox", { name: "在当前 HTML 中查找" });
    await search.fill("课末连续文本");
    await until(async () => await view.locator(".ss-html-find [role=status]").textContent() === "1 / 1", "find at end of long course");
    assert.equal(await frame.locator("body").evaluate(() => [...CSS.highlights.get("he-current")][0].toString()), "课末连续文本");
  }, async (vault) => { await writeFile(join(vault, "Course.html"), longCourse); }));
