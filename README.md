# HTMLeditor+

[English](README.md) · [简体中文](README.zh-CN.md) · [Download the latest release](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest)

Open, preview, and visually edit HTML files, tables, and supported charts inside Obsidian.

## Install

Requires Obsidian 1.10.0 or later. Use HTMLeditor+ 0.4.0 with Obsidian Desktop 1.8.7 through 1.9.x.

**Mobile preview** · Version 0.6.3 enables installation on Android and iOS. Reading, chart rendering, editing, and saving have been tested in Obsidian’s phone emulator. Physical device testing is pending. If you encounter a problem, include your device, OS version, Obsidian version, and the step that failed in your report.

### From the Obsidian community directory

In Obsidian, go to **Settings → Community plugins → Browse**, search for **HTMLeditor+**, and select **Install → Enable**. If Restricted mode is on, select **Turn on community plugins** first.

### From a GitHub ZIP

1. Download `HTMLeditor-plus-<version>.zip` from [GitHub Releases](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest).
2. Extract the ZIP and copy the entire folder it contains into your vault’s `.obsidian/plugins/` directory.
3. Reopen Obsidian and turn on **HTMLeditor+** under **Settings → Community plugins → Installed plugins**.

The three individual release files, `main.js`, `manifest.json`, and `styles.css`, can also be copied into that plugin folder. Both interface languages and all bundled runtimes are included in the same package.

## Use

- Open your own `.html` or `.htm` file in the vault, or open the command palette and run **HTMLeditor+: Import HTML file**. Import follows Obsidian’s attachment location setting. Keep any companion images, styles, and scripts in the same relative locations as in the original document.
- HTML opens in reading mode and fills the content pane. Select **Read fullscreen** in the toolbar to expand the document. Press **Esc** or select **Exit fullscreen** to return.
- In reading or fullscreen mode, use the search icon or press `Ctrl/Cmd+F` to find visible text on the current page. Press `Enter` for the next match, `Shift+Enter` for the previous one, and `Esc` to close the search bar.
- Select text and choose **Copy as Markdown** or **Copy plain text**. Markdown retains common formatting and includes a source link to the chapter when available.
- Click **Edit** and select an element. The right-hand Properties panel includes content, layout, typography, and appearance. Select a table to edit its cells in a grid or paste tab-separated data.
- On supported charts, edit the title, color, legend, and data. Use the grid for common data points and JSON for complex configurations.
- Click **Save** or press `Ctrl/Cmd+S`. If the file changed on disk, **Save edited copy** preserves both versions.
- Switch **Interface language** in the editor toolbar or under **Settings → HTMLeditor+**. The available options are **Follow Obsidian**, **简体中文**, and **English**.

If another plugin owns the HTML extension, use **Open in HTMLeditor+** from the file menu. To make HTMLeditor+ the default, disable the competing viewer and reload Obsidian.

### Embed part of an HTML file in a note

Open **HTML chapters**, find the heading or element ID, and select **Copy Markdown embed block** next to it. Paste the block into a Markdown note and open Reading view or Live Preview. Edit the optional `600x400` suffix to set the width and height in pixels. The embed shrinks to fit narrower panes.

````markdown
```html-editor-embed
/Reports/Industry research.html#overview|600x400
```
````

Embeds refresh when the source HTML or its local styles and assets change. Supported fragments include sections, elements with IDs such as cards, static charts, and built-in HTMLeditor+ charts. Scripts from the original HTML run only when you open the full document. Use **Open HTML source** to jump back to the original fragment. If you move or rename the HTML file, update its path in the code block.

### Organize HTML in your vault

- Open **HTML file properties** to edit a title, tags, and typed properties stored inside the HTML file. Use **Advanced JSON** for nested values. Run **HTMLeditor+: Search HTML content** to search text and properties, or enter a nested tag such as `#ai/research`.
- In edit mode, select text in a paragraph and use **Internal link** to choose an HTML file or Markdown note and a destination chapter. Use **HTML chapters** to jump to a heading or copy its link into a note. When Obsidian reports a rename or move, HTMLeditor+ updates matching HTML links. The switch is under **Settings → HTMLeditor+**.
- Open **HTML knowledge** from the ribbon or command palette to search HTML and Markdown together, browse shared tags, and follow backlinks and outgoing links. In **Links**, choose **View graph** to explore the selected file’s neighbors. These plugin views work alongside Obsidian’s core Search, Tags, Backlinks, and Graph views.
- On Obsidian 1.10 or later, run **Create an HTML library** to create a Base with an **HTML properties** view. Use **Edit properties** on any card to save changes directly to that HTML document.
- Enable **Use HTML properties in Bases filters and formulas** and install [Advanced Metadata Cache](https://community.obsidian.md/plugins/advanced-metadata-cache) with its Non-Markdown module enabled. For a property named `status`, filter with `note.status == "learning"` or use `if(note.status, note.status, "")` in a formula.

## Compatibility and privacy

- Bundled offline runtimes cover ECharts, ECharts Wordcloud, Chart.js, D3, and Plotly. Editing adapters cover supported ECharts and Chart.js instances, plus some SVG charts that can be converted.
- Embedded HTML presentations that use `srcdoc` support preview and navigation. Visual editing operates on the outer document of these presentations.
- Charts that need other libraries can use compatible scripts supplied as local vault files. This package does not distribute Highcharts. Remote scripts, network APIs, external iframes, and PDF/PPTX export are outside the supported workflow.
- HTML runs in an isolated canvas. Use HTML files from sources you trust. The plugin has no telemetry or cloud service. Your files stay in the vault, and saves preserve authored relative resource links.

## Development

Requires Node.js 22 or later.

```sh
npm ci
npm run lint:review
npm test
npm run package
```

The release files and installable ZIP are written to `dist/`. Set `SIERRA_OBSIDIAN_EXE` to a local Obsidian executable and run `npm run test:obsidian` for desktop integration tests. Tests use an isolated temporary vault. To include the optional Bases integration test, set `HTML_EDITOR_PLUS_TEST_AMC` to a directory containing the `main.js` and `manifest.json` from Advanced Metadata Cache 2.7.2.

Maintained by [poopoo5194379](https://github.com/poopoo5194379). See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICE.md).
