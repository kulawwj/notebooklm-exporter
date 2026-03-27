# NotebookLM Bulk Exporter

一个运行在 Windows 本地的 `TypeScript + Playwright` 导出工具，用来**批量导出 NotebookLM 中已经存在的音频和幻灯片文件**。

它解决的核心问题是：

- NotebookLM 官方界面更适合单个操作，不适合批量整理
- 已生成的 `Audio Overview` 和 `Slide Deck` 需要一个可重复执行的导出流程
- 手工逐个点下载容易漏项，也不方便失败后继续跑

目前支持导出：

- `Audio Overview`
- `Slide Deck` 的 `PowerPoint (.pptx)`
- 当 `.pptx` 菜单项不存在时，自动回退到 `PDF`

## 这是什么

这不是云服务，也不是浏览器插件，而是一个**本地自动化导出工具**：

- 使用专用 Chrome profile，手动登录一次后复用会话
- 先扫描全部 notebooks，再批量导出
- 支持断点续跑、跳过已完成项、失败留证
- 每个 notebook 生成独立输出目录和 `manifest.json`
- 提供 CLI，也提供适合普通用户的 PyCharm / GUI 启动方式

## 能解决什么问题

- 批量整理多个 NotebookLM 项目的导出文件
- 避免手工逐个打开 notebook、逐个点下载
- 导出中断后继续跑，而不是全部重来
- 在 UI 变化或导出失败时保留截图、trace、结构化报告，便于排查

## 快速开始

### 1. 环境要求

- Windows
- Node `>= 22.11.0`
- 已安装 Chrome
- Python `>= 3.10`
- 若使用 PyCharm GUI 启动器，需要安装 `PyQt5`

安装依赖前，建议先关闭 Playwright 的浏览器下载：

```powershell
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1"
```

然后安装并构建：

```powershell
npm install
npm run build
```

### 2. 首次登录 NotebookLM

```powershell
npm run login
```

浏览器会打开 NotebookLM；你手动完成登录后，登录态会保存在本地 profile 中。

### 3. 扫描 notebook 列表

```powershell
npm run scan
```

### 4. 批量导出

```powershell
npm run export
```

如果导出中途中断，可以继续执行：

```powershell
npm run resume
```

如果想先检查登录态和页面选择器：

```powershell
npm run doctor
```

## 效果预览

公开发布前建议补这 3 类素材：

- 首页 GIF：展示 `login -> scan -> export` 的完整流程
- GUI 截图：展示“未操作 / 已下载”双列表界面
- 导出结果截图：展示单个 notebook 目录和 `manifest.json`

建议把素材放到 `docs/assets/`，然后在这里插入：

```md
![GUI Preview](docs/assets/gui-overview.png)
![Export Result](docs/assets/export-result.png)
```

## 公开版说明

- 本公开版仓库已排除包含真实 NotebookLM 页面数据的离线快照夹具。
- 若需继续补充页面快照测试，建议使用脱敏的最小 HTML 夹具替代真实页面导出结果。

## 主要命令

```powershell
npm run login
npm run scan
npm run export
npm run resume
npm run doctor
```

也可以直接运行编译后的 CLI：

```powershell
node dist/index.js export --limit 10
```

## PyCharm 一键启动

如果你希望在 PyCharm 里直接点运行，可以使用根目录脚本：

```powershell
python run_in_pycharm.py
```

脚本特性：

- 默认启动 `PyQt5` GUI 管理界面
- GUI 会自动把 notebook 分成 `未操作` 和 `已下载` 两个列表
- GUI 顶部提供 `初始化`、`登录`、`扫描`、`导出`、`继续未完成`、`doctor`、`一键全流程` 等按钮
- 每条记录带勾选框，可批量从 `未操作` 移到 `已下载`，或从 `已下载` 移回 `未操作`
- 支持删除任一列表中的勾选项；删除会真正移除 `state.sqlite` 中的 notebook / artifact 状态，并删除本地导出目录
- 可对选中的单条 notebook 直接执行 `导出`、`doctor`、`复制链接`、`打开目录`
- 会自动检查 `node_modules` 和 `dist/index.js`，缺失时自动补装/构建

如未安装 PyQt5，可先执行：

```powershell
python -m pip install PyQt5
```

如果你想跳过 GUI，直接执行某个动作或使用旧终端菜单，也可以传参数：

```powershell
python run_in_pycharm.py --action full
python run_in_pycharm.py --action doctor
python run_in_pycharm.py --cli-menu
```

## 常用参数

- `--data-dir <path>` 指定运行时数据目录
- `--out-dir <path>` 指定最终导出目录
- `--selector-file <path>` 使用自定义 selector JSON
- `--headless` 使用无头模式
- `--timeout-ms <ms>` 覆盖默认超时
- `--no-trace` 关闭 trace 收集
- `--keep-success-trace` 成功样本也保留 trace
- `--url <url>` 只处理某一个 notebook
- `--limit <count>` 限制处理数量

其中 `doctor` 额外支持：

- `--url <url>`：即使 state DB 中还没有该 notebook，也直接按 URL 诊断
- `--limit <count>`：批量诊断多个 notebook；优先使用 state DB，空库时回退到 `notebooks.json`

## 输出结构

默认运行时数据目录：

```text
.\.runtime\
  reports\
  traces\
  screenshots\
  logs\
  profile\
  downloads\
```

默认导出目录：

```text
.\exports\
```

单个 notebook 输出示例：

```text
机器学习导论__a1b2c3\
  audio__001__default.m4a
  slide__001__presenter-slides.pptx
  manifest.json
```

新增输出：

- `reports/doctor-*.json`：doctor 结构化诊断报告
- `screenshots/doctor-*.png` / `traces/doctor-*.zip`：doctor 失败留证
- `reports/export-run-*.json` / `reports/resume-run-*.json`：批次级汇总报告
- `manifest.json` 内新增 `artifactGroups`，显式标记 `audio` / `slide` 是否因无产物而 `skipped`

## 当前实现边界

- 默认只导出现有产物，不自动生成新的 audio 或 slide
- slide 默认走 `.pptx`
- 失败时保存 `screenshot` 和 `trace.zip`
- 导出批次支持 `partial` 状态，用于表达“部分成功、部分失败”的运行结果
- 若启用 `--keep-success-trace`，成功样本也会保留 trace 以便回放核验
- 因 NotebookLM UI 可能变动，若选择器失效，请优先运行 `doctor` 后调整 selector JSON
