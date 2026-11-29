# HTMLeditor+

[English](README.md) · [简体中文](README.zh-CN.md) · [下载最新版本](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest)

在 Obsidian 桌面端打开、预览和可视化编辑 HTML 文件、表格及受支持的图表。

## 安装

需要 Obsidian 桌面端 1.8.7 或更新版本。

### 从 Obsidian 社区安装

在 Obsidian 打开「设置 → 第三方插件 → 浏览」，搜索 **HTMLeditor+**，点击「安装」，再点击「启用」。如果开启了安全模式，先点击「启用第三方插件」。

### 从 GitHub 安装 ZIP

1. 从 [GitHub Releases](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest) 下载 `HTMLeditor-plus-<version>.zip`。
2. 解压，将完整的 `sierrastudio-html-editor` 文件夹放入库里的 `.obsidian/plugins/`。
3. 重新打开 Obsidian，在「设置 → 第三方插件 → 已安装插件」打开 **HTMLeditor+** 右侧的开关。

也可以把 Release 里的 `main.js`、`manifest.json` 和 `styles.css` 三个文件放到上述插件文件夹。一个安装包同时包含中英文界面和所有内置运行库。

## 使用

- 打开库里自己的 `.html` 或 `.htm` 文件，或打开命令面板，运行「HTMLeditor+：导入 HTML 文件」。导入位置跟随 Obsidian 的附件设置。图片、样式和脚本等配套资源需要保留原有相对路径。
- 点击「进入编辑」，在画布选择元素。右侧属性栏可编辑内容、布局、文字和外观。选中文档中的表格后，可以逐格修改或粘贴制表符分隔的数据。
- 受支持的图表可以改标题、颜色、图例和数据。常用数据点用网格编辑，复杂数据用 JSON。
- 点击「保存」或按 `Ctrl/Cmd+S`。如果磁盘文件已有改动，可以选择「另存编辑副本」，保留两份版本。
- 在编辑器顶部工具栏或「设置 → HTMLeditor+」切换界面语言，可选「跟随 Obsidian」「简体中文」或「English」。

若 HTML 扩展名已经被另一个插件接管，可用文件右键菜单的「在 HTMLeditor+ 中打开」。需要让 HTMLeditor+ 默认打开时，停用冲突的查看器并重载 Obsidian。

## 兼容性和隐私

- 内置 ECharts、ECharts 词云、Chart.js、D3 和 Plotly 离线运行库。数据编辑支持识别出的 ECharts 和 Chart.js 图表，以及部分可转换的 SVG 图表。
- 用 `srcdoc` 组织内嵌页面的 HTML 演示支持预览和翻页。可视化编辑作用于这类演示的外层文档。
- 依赖其他库的图表可以读取库内的兼容脚本。安装包不分发 Highcharts。远程脚本、外部接口、外链 iframe 和 PDF/PPTX 导出属于当前支持范围之外。
- HTML 在隔离画布中运行，请使用来源可信的文件。插件没有遥测或云端服务。文件保存在 Obsidian 库内，保存时保留作者的相对资源链接。

## 开发

需要 Node.js 22 或更新版本。

```sh
npm ci
npm run lint:review
npm test
npm run package
```

标准发布文件与安装 ZIP 输出到 `dist/`。设置环境变量 `SIERRA_OBSIDIAN_EXE` 指向本机的 Obsidian 程序，再运行 `npm run test:obsidian`，即可在独立临时库里执行桌面集成测试。

插件由 [poopoo5194379](https://github.com/poopoo5194379) 维护。HTMLeditor+ 复用了 MIT 许可下的部分 SierraStudio 编辑运行时。参见 [许可证](LICENSE) 和[第三方声明](THIRD_PARTY_NOTICE.md)。
