# HTMLeditor+

[English](README.md) · [简体中文](README.zh-CN.md) · [下载最新版本](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest)

在 Obsidian 中打开、预览和可视化编辑 HTML 文件、表格及受支持的图表。

## 安装

需要 Obsidian 1.10.0 或更新版本。Obsidian 桌面端 1.8.7 至 1.9.x 可使用 HTMLeditor+ 0.4.0。

**移动端试用** · 从 0.6.3 起开放 Android 和 iOS 安装。阅读、图表显示、编辑和保存已在 Obsidian 手机模拟模式下验证，仍待真机测试。反馈问题时，请附上设备型号、系统版本、Obsidian 版本和出现问题的操作步骤。

### 从 Obsidian 社区安装

在 Obsidian 打开「设置 → 第三方插件 → 浏览」，搜索 **HTMLeditor+**，点击「安装」，再点击「启用」。如果开启了安全模式，先点击「启用第三方插件」。

### 从 GitHub 安装 ZIP

1. 从 [GitHub Releases](https://github.com/poopoo5194379/HTMLeditor-plus/releases/latest) 下载 `HTMLeditor-plus-<version>.zip`。
2. 解压 ZIP，将压缩包里的整个文件夹放入库里的 `.obsidian/plugins/`。
3. 重新打开 Obsidian，在「设置 → 第三方插件 → 已安装插件」打开 **HTMLeditor+** 右侧的开关。

也可以把 Release 里的 `main.js`、`manifest.json` 和 `styles.css` 三个文件放到上述插件文件夹。一个安装包同时包含中英文界面和所有内置运行库。

## 使用

- 打开库里自己的 `.html` 或 `.htm` 文件，或打开命令面板，运行「HTMLeditor+：导入 HTML 文件」。导入位置跟随 Obsidian 的附件设置。图片、样式和脚本等配套资源需要保留原有相对路径。
- 打开 HTML 后默认进入阅读视图，正文铺满内容区。点工具栏的「全屏阅读」可放大文档，按 **Esc** 或点「退出全屏」即可返回。
- 在普通或全屏阅读中，点搜索图标或按 `Ctrl/Cmd+F` 查找当前页面的可见文字。按 `Enter` 跳到下一处，`Shift+Enter` 返回上一处，`Esc` 关闭查找。
- 选中正文后可点「复制为 Markdown」或「复制纯文本」。Markdown 保留常用格式并附上来源链接，有章节标题时优先链接到该章节。
- 点击「进入编辑」，在画布选择元素。右侧属性栏可编辑内容、布局、文字和外观。选中文档中的表格后，可以逐格修改或粘贴制表符分隔的数据。
- 受支持的图表可以改标题、颜色、图例和数据。常用数据点用网格编辑，复杂数据用 JSON。
- 点击「保存」或按 `Ctrl/Cmd+S`。如果磁盘文件已有改动，可以选择「另存编辑副本」，保留两份版本。
- 在编辑器顶部工具栏或「设置 → HTMLeditor+」切换界面语言，可选「跟随 Obsidian」「简体中文」或「English」。

若 HTML 扩展名已经被另一个插件接管，可用文件右键菜单的「在 HTMLeditor+ 中打开」。需要让 HTMLeditor+ 默认打开时，停用冲突的查看器并重载 Obsidian。

### 把 HTML 的一部分嵌入笔记

打开「HTML 章节」，找到标题或元素 ID，点右侧的「复制 Markdown 嵌入块」。把代码块粘贴到 Markdown 笔记，在阅读视图或实时预览中查看。后缀 `600x400` 可以调整宽高，单位为像素，窄栏会自动缩窄嵌入块。

````markdown
```html-editor-embed
/Reports/行业研究.html#overview|600x400
```
````

原 HTML 或它引用的库内样式、资源更新后，嵌入内容会刷新。支持章节、带 ID 的卡片等元素、静态图表和 HTMLeditor+ 内置图表。原文自带脚本在打开完整 HTML 时运行。点击「打开 HTML 原文」可返回引用位置。如果移动或改名了 HTML 文件，在代码块里修改路径即可。

### 管理库里的 HTML

- 点击「HTML 文件属性」，用可视化字段编辑标题、标签和自定义属性，内容保存到 HTML 原件。嵌套属性可以使用「高级 JSON」。用命令「HTMLeditor+：搜索 HTML 内容」查正文和属性，也可以输入 `#AI/学习` 之类的层级标签。
- 在编辑模式选中同一段落内的文字，点「内部链接」，选择 HTML 或 Markdown 文件及目标章节。点「HTML 章节」可以跳到标题或复制链接。Obsidian 发出改名或移动事件时，HTMLeditor+ 会更新对应 HTML 链接。开关位于「设置 → HTMLeditor+」。
- 从左侧工具栏或命令面板打开「HTML 知识管理」，在同一侧栏搜索 HTML 和 Markdown、浏览共同标签、查看反向链接和出站链接。进入「链接」后点「查看图谱」，可以沿着当前文件的链接逐个探索。插件视图与 Obsidian 内置的搜索、标签、反链和关系图并行使用。
- Obsidian 1.10 或更高版本可运行「新建 HTML 资料库」，创建带「HTML 属性」视图的 Base。点击卡片的「编辑属性」，修改会直接保存到对应的 HTML 文件。
- 安装 [Advanced Metadata Cache](https://community.obsidian.md/plugins/advanced-metadata-cache)，启用它的 Non-Markdown 模块，再打开「在 Bases 筛选和公式中使用 HTML 属性」。例如，用 `note.status == "learning"` 筛选，或用公式 `if(note.status, note.status, "")` 显示状态。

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

标准发布文件与安装 ZIP 输出到 `dist/`。设置环境变量 `SIERRA_OBSIDIAN_EXE` 指向本机的 Obsidian 程序，再运行 `npm run test:obsidian`，即可在独立临时库里执行桌面集成测试。要运行可选的 Bases 集成测试，把 `HTML_EDITOR_PLUS_TEST_AMC` 指向含 Advanced Metadata Cache 2.7.2 的 `main.js` 和 `manifest.json` 的目录。

插件由 [poopoo5194379](https://github.com/poopoo5194379) 维护。参见 [许可证](LICENSE) 和[第三方声明](THIRD_PARTY_NOTICE.md)。
