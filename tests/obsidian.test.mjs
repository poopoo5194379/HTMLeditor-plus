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
