# Glyphibe

在上下文中理解代码。Glyphibe 是一个 Chrome 扩展：直接读取你正在浏览的 GitHub
文件，在本地解释所选函数、证据、关系、潜在影响以及背后的编程概念。公开仓库
无须令牌；私有仓库使用你提供的只读令牌。

源码版本 **1.2.0**。已发布产物及其审批状态见
[GitHub Releases](https://github.com/styayur/glyphibe/releases)。
[发布门禁](docs/development/release-gates.md)区分已验证、待验项目及限制。
[English](README.md)。

<p>
<img src="docs/images/extension-explain.png" alt="打包扩展在真实 GitHub 页面解释 calculate 函数" width="24%">
<img src="docs/images/extension-structure.png" alt="打包扩展 Structure 视图列出函数与源码范围" width="24%">
<img src="docs/images/native-galaxy.png" alt="实际安装的桌面版 Galaxy，选中函数及其源码" width="24%">
<img src="docs/images/native-frontier.png" alt="已安装桌面版 Frontier 展示真实的双函数调用邻域" width="24%">
</p>

前两张截图来自打包后的扩展侧边栏文档，运行在真实 GitHub 页面上；由于 Chrome
不提供原生侧边栏的自动化接口，自动化将该文档作为标签页打开。后两张来自实际
安装运行的 Windows 桌面应用。全部使用本项目原创公开测试夹具。实际执行记录见
[扩展验收记录](docs/development/extension-acceptance.md)。

## 浏览器扩展（主要界面）

- **Lens**：在 GitHub 文件中选择代码行，侧边栏解析所在函数，显示带源码行号的
  观察/推断证据和四档深度。点击节点会在页面中高亮精确行。
- **Context**：搜索文件或整个仓库，跨文件追踪调用与引用，查看有界图谱、调用链
  和有方向的修改影响。仓库分析可增量、可取消、可重试，并如实报告覆盖范围。
- 深/浅/跟随系统主题、中英文界面，侧边栏跟随 GitHub Turbo 导航而无需刷新。
- **只在本地**：共享 Rust 内核编译为 WebAssembly，在独立 Worker 中运行。无模型、
  无 API Key、无云端、无遥测，不上传源码；不执行被分析代码，也不安装其依赖。

安装发行包：打开 `chrome://extensions` 启用开发者模式，选择 **Load unpacked**，
指向解压后的 `Glyphibe-1.2.0-chrome-extension.zip` 文件夹。需要 Chrome 116 或更高。
安装、令牌、私有仓库、缓存与限制见[扩展指南](docs/user-guide/browser-extension.md)。

## 桌面、CLI 与 MCP

同一内核驱动原生程序：

- **桌面**：Tauri 应用，提供 Frontier、Dense、Cluster、三维 Galaxy、六层架构、
  解释平面、知识与教学。
- **CLI**：`glyphibe analyze|graph|search|trace|explain|impact|kb|export|doctor`，
  有界扫描与外置 SQLite 缓存。
- **MCP**：标准 stdio 服务，在读工具范围内限定于所选仓库；仅在显式参数下允许
  提案写入。

Windows x64 发行文件：

| 文件 | 用途 |
|---|---|
| `Glyphibe-1.2.0-chrome-extension.zip` | Chrome/Chromium 扩展，解压加载 |
| `Glyphibe_1.2.0_x64-setup.exe` | 桌面安装器；安装后启动 Glyphibe |
| `Glyphibe-1.2.0-windows-x64-portable.zip` | 完整解压后运行 `glyphibe-desktop.exe` |
| `Glyphibe-1.2.0-windows-x64-cli.zip` | 完整解压后运行 `glyphibe.exe --help`，无需 GUI |

保留随附的 `licenses` 目录。单独的 CLI 可执行文件应同时取得
`Glyphibe-1.2.0-licenses.zip`。桌面程序需要 Microsoft WebView2；CLI 需要
[Microsoft Visual C++ v14 x64 运行库](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)。
原生安装包未签名，Windows 可能显示发布者或 SmartScreen 警告。使用
`Get-FileHash 文件 -Algorithm SHA256` 与发布的 `SHA256SUMS` 比对。平台和安装
生命周期证据见[安装指南](docs/user-guide/installation.md)与发布门禁。源码版本号
本身不表示下载产物已经获准发布。

## 从源码构建

需要 Rust 1.98.1、Node.js 24 或更新版本；桌面端还需要对应平台的
[Tauri 环境](https://v2.tauri.app/start/prerequisites/)。Windows 需要 MSVC
Build Tools 和 WebView2。

```sh
cargo install --locked --path crates/glyphibe-cli
glyphibe analyze tests/fixtures/python

# 浏览器内核
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown -p glyphibe-browser
node scripts/wasm-smoke.mjs

# 扩展
cd apps/extension
npm ci
npm run build        # 复制 target/wasm32-unknown-unknown/release/glyphibe_browser.wasm
npm test             # vitest
npm run typecheck && npm run lint
npm run test:e2e     # Playwright，针对打包后的 dist/
npm run package      # 生成 Glyphibe-<version>-chrome-extension.zip 和 SHA256SUMS

# 桌面
cd ../desktop
npm ci
npm run tauri -- dev
```

`apps/extension/dist` 是构建产物，打包前请重新构建。WASM ABI 与 Worker 边界见
[浏览器架构](docs/architecture/browser-extension.md)，实测浏览器耗时见
[性能报告](docs/benchmarks/extension-performance.md)。

## 第一次使用

1. 打开 GitHub 上受支持的文件，点击 Glyphibe 图标打开侧边栏；选择代码行以定位函数。
2. 在 **Explain** 中查看证据、源码行号，并用 1–4 切换深度。
3. **Structure** 搜索并跳转节点，**Trace** 查看有界调用与影响，**Learn** 使用
   原创双语概念问答。
4. 选择 **Analyze the whole repository** 获取跨文件上下文，随时 **Cancel** 与
   **Retry**；覆盖范围和被跳过文件会列出。
5. 在 **Settings** 中为私有仓库填入只读令牌、查看缓存或清除令牌。私有缓存需主动启用。

桌面版：选择 **Open folder**，没有 Git 的普通目录也可以分析。缓存位于应用的
用户缓存目录。快捷键 Ctrl+K 搜索、Ctrl+O 打开、F 专注、Esc 恢复。浏览器导入
`glyphibe export` 的 JSON；完整源码教学通过桌面 Rust 宿主运行。

参见[桌面指南](docs/user-guide/desktop.md)、
[CLI/MCP 指南](docs/user-guide/cli-and-mcp.md)及
[知识与教学](docs/user-guide/knowledge-and-teaching.md)。

## 限制、证据与隐私

Observed 表示语法事实，Inferred 表示算法推断，Proposed 表示未接受的建议，
Verified 要求独立验证。结构社区不能证明业务领域。动态调用、反射、未经证明的
跨语言桥接、通配导入与再导出、TypeScript 路径别名和自定义 Rust 源码布局仍有
限制，尚未实现 LSP 补充。教学解释已记录的语法与概念，不计算运行时值，也不证明
业务意图。核心分析期间源码保留在本地。

浏览器扩展解析 Python、Rust、JavaScript 与 TypeScript/TSX，来源为 GitHub 渲染
代码或 REST/raw 请求；跳过 LFS 指针、二进制、符号链接、子模块与不支持的文件，
并披露截断的目录树和预算。匿名 GitHub API 限每 IP 每小时 60 次；文件级分析使用
页面源码，不产生 API 请求。详见
[扩展指南](docs/user-guide/browser-extension.md#limits-and-honest-status)。

[基准报告](docs/benchmarks/)区分实测和未验证目标。密度只改变投影，不改变事实；
二维上限为 10,000 节点，Galaxy 最大 2,000 节点并提供设备降级。原生默认扫描预算为
20,000 文件、单文件 2 MiB、总源码 256 MiB、250,000 条提取事实。跨平台和安装
声明以实际验证为准。

原创代码和默认原创知识采用 MPL-2.0，依赖保留各自许可证。参见
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)、
[清单](docs/development/dependency-inventory.json)及
[研究](docs/research/competitive-analysis.md)。未复制受限制的参考源码。
另请阅读 [SECURITY.md](SECURITY.md)、[CONTRIBUTING.md](CONTRIBUTING.md)
和 [SUPPORT.md](SUPPORT.md)。
