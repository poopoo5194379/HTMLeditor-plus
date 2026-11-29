# HTMLeditor+

[English](README.md) · [简体中文](README.zh-CN.md) · [Download the latest release](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest)

Open, preview, and visually edit HTML files, tables, and supported charts inside Obsidian Desktop.

## Install

Requires Obsidian Desktop 1.8.7 or later.

### From the Obsidian community directory

In Obsidian, go to **Settings → Community plugins → Browse**, search for **HTMLeditor+**, and select **Install → Enable**. If Restricted mode is on, select **Turn on community plugins** first.

### From a GitHub ZIP

1. Download `HTMLeditor-plus-<version>.zip` from [GitHub Releases](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest).
2. Extract the entire `sierrastudio-html-editor` folder into your vault’s `.obsidian/plugins/` directory.
3. Reopen Obsidian and turn on **HTMLeditor+** under **Settings → Community plugins → Installed plugins**.

The three individual release files, `main.js`, `manifest.json`, and `styles.css`, can also be copied into that plugin folder. Both interface languages and all bundled runtimes are included in the same package.

## Use

- Open your own `.html` or `.htm` file in the vault, or open the command palette and run **HTMLeditor+: Import HTML file**. Import follows Obsidian’s attachment location setting. Keep any companion images, styles, and scripts in the same relative locations as in the original document.
- Click **Edit** and select an element. The right-hand Properties panel includes content, layout, typography, and appearance. Select a table to edit its cells in a grid or paste tab-separated data.
- On supported charts, edit the title, color, legend, and data. Use the grid for common data points and JSON for complex configurations.
- Click **Save** or press `Ctrl/Cmd+S`. If the file changed on disk, **Save edited copy** preserves both versions.
- Switch **Interface language** in the editor toolbar or under **Settings → HTMLeditor+**. The available options are **Follow Obsidian**, **简体中文**, and **English**.

If another plugin owns the HTML extension, use **Open in HTMLeditor+** from the file menu. To make HTMLeditor+ the default, disable the competing viewer and reload Obsidian.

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

The release files and installable ZIP are written to `dist/`. Set `SIERRA_OBSIDIAN_EXE` to a local Obsidian executable and run `npm run test:obsidian` for desktop integration tests. Tests use an isolated temporary vault.

Maintained by [poopoo5194379](https://github.com/poopoo5194379). HTMLeditor+ includes parts of the MIT-licensed SierraStudio editor runtime. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICE.md).
