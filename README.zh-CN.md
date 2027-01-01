# Glyphibe

在 GitHub 上读到一行陌生代码，双击一个词，Glyphibe 就在 Chrome 侧栏中解释它在这里做了什么。想改动一段代码时，可以先找到定义、检查调用方，再决定还需要读哪些文件。

**Renaissance · 2026.12.0** · [扩展安装](docs/user-guide/browser-extension.md) · [正式下载](https://github.com/styayur/glyphibe/releases/latest) · [English](README.md)

![Chrome 原生侧栏与 GitHub 源码](docs/images/lucidity/window.png)

截图来自打包后的 1.3.4 扩展与真实 GitHub 页面。[Chrome 原生侧栏记录及 Focus 对照](docs/development/lucidity-chrome.md)

试试 [Python 示例的第 23 行](https://github.com/styayur/glyphibe/blob/1ddbf69e2f73876f7ef725ca269ffca5b43b0025/tests/fixtures/python/main.py#L23)。这里把 `value` 交给 `calculate`，用返回值给 `base` 赋值。选中 `calculate`，跳到定义，再切换到「代码块」，就能看到不同条件下可能返回的结果。

[跨文件追踪、Diff 和引用导出](docs/user-guide/spectrum.md)

按 Ctrl+K 查找符号或命令，在 ⓘ 中调整语言、主题并查看诊断。项目采用 [CalVer 和独立数据版本](docs/development/calver.md)。[路线图](ROADMAP.md) · [扩展架构](docs/architecture/browser-extension.md) · [分析流程](docs/architecture/analysis-pipeline.md)

## 顺着问题读下去

- **这段代码做了什么？** 选择一行或多行，查看读取、写入、调用和分段解释。没有选区也可以输入起止行。点「源码」回到 GitHub 对应位置。
- **这个词是什么意思？** 在「看懂、语法、机制、设计」之间切换，点术语看释义。教学示例和项目源码分开展示。
- **修改它会影响哪里？** 从词进入代码块，查看静态调用和可能受影响的关系。遇到动态调用、权限问题和不完整页面时，先看限制说明。
- **接下来读哪个文件？** 文件目录列出声明和导入。架构视图从当前文件的依赖线索开始。只有主动请求时才分析整个仓库，可以取消、重试。
- **这项配置代表什么？** TOML 视图将字段、类型和所属表放在一起。配置读取程序决定实际行为，声明的命令永不执行。

分析在浏览器本地进行，无需模型或 AI 密钥，不上传源码，不记录遥测，也不执行所读代码。支持中英文、浅色、深色和跟随系统。点 ⓘ 修改偏好或查看分析详情。

在 Chrome 116 或更高版本打开 `chrome://extensions`，启用开发者模式，选择 **加载已解压的扩展程序** 并指向扩展 ZIP 解压后的目录。参阅[学习指南](docs/user-guide/learning.md)和[扩展指南](docs/user-guide/browser-extension.md)。

## 桌面、CLI 与 MCP

桌面应用、命令行工具（CLI）和模型上下文协议（MCP）服务共用同一套 Rust 分析引擎。

- **桌面**：Tauri 应用，提供 Frontier、Dense、Cluster、三维 Galaxy、六层架构、
  解释平面、知识与教学。
- **CLI**：运行 `glyphibe --help` 查看所有命令。用 `analyze` 为目录建立索引，用 `search` 查找名称，用 `spectrum` 检查依赖。扫描有用量上限，SQLite 索引保存在源码目录之外。
- **MCP**：通过标准输入输出提供服务，读取范围限于所选仓库。只有启动时明确允许，才能写入提案。

下表列出本版源码对应的文件名。安装时以 [Latest](https://github.com/styayur/glyphibe/releases/latest) 所列版本为准，文件和校验和应来自同一版。[升级与回滚](docs/development/calver.md)

| 文件 | 用途 |
|---|---|
| `Glyphibe-2026.12.0-chrome-extension.zip` | Chrome/Chromium 扩展，解压加载 |
| `Glyphibe_2026.12.0_x64-setup.exe` | 桌面安装器；安装后启动 Glyphibe |
| `Glyphibe-2026.12.0-windows-x64-portable.zip` | 完整解压后运行 `glyphibe-desktop.exe` |
| `Glyphibe-2026.12.0-windows-x64-cli.zip` | 完整解压后运行 `glyphibe.exe --help`，无需 GUI |

保留随附的 `licenses` 目录。单独的 CLI 可执行文件应同时取得
`Glyphibe-2026.12.0-licenses.zip`。桌面程序需要 Microsoft WebView2；CLI 需要
[Microsoft Visual C++ v14 x64 运行库](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)。
原生安装包未签名，Windows 可能显示发布者或 SmartScreen 警告。使用
`Get-FileHash 文件 -Algorithm SHA256` 与发布的 `SHA256SUMS` 比对。平台和安装
生命周期证据见[安装指南](docs/user-guide/installation.md)与[Renaissance 发行记录](docs/development/renaissance.md)。源码版本号
本身不表示下载产物已经获准发布。

## 从源码构建

需要 Rust 1.98.1、Node.js 24 或更新版本；桌面端还需要对应平台的
[Tauri 环境](https://v2.tauri.app/start/prerequisites/)。Windows 需要 MSVC
Build Tools 和 WebView2。

```sh
cargo install --locked --path crates/glyphibe-cli
glyphibe analyze tests/fixtures/python
```

[扩展构建](docs/user-guide/browser-extension.md#build-from-source) · [架构](docs/architecture/browser-extension.md) · [贡献](CONTRIBUTING.md)

## 第一次使用

1. 在 GitHub 打开支持的文件，点 Glyphibe 图标。双击一个词，或用 GitHub 行号选择一段代码。
2. 阅读首句，按需切换尺度和深度。打开源码证据或相关术语。
3. 在「继续探索」中查找符号、查看依赖和可能影响，或主动分析整个仓库。在「信息与设置」管理私有仓库所需的只读令牌。Renaissance 只在后台进程内存中保存令牌。进程重启后需重新验证并再次同意私有缓存。清理失败时请重试，并在 GitHub 撤销不再使用的令牌。[授权和限制](SECURITY.md#browser-extension)。

桌面版：选择 **Open folder**，没有 Git 的普通目录也可以分析。缓存位于应用的
用户缓存目录。Ctrl+K 打开命令和符号搜索，扫描期间则移到进度提示。Ctrl+O 打开目录，F 切换专注模式，Esc 恢复控件。桌面界面的浏览器版本可以导入 `glyphibe export` 生成的 JSON。完整的源码教学由桌面端的 Rust 程序提供。

参见[桌面指南](docs/user-guide/desktop.md)、
[CLI/MCP 指南](docs/user-guide/cli-and-mcp.md)及
[知识与教学](docs/user-guide/knowledge-and-teaching.md)。

## 限制、证据与隐私

Observed 表示语法事实，Inferred 表示算法推断，Proposed 表示未接受的建议，
Verified 要求独立验证。结构社区不能证明业务领域。动态调用、反射、未经证明的
跨语言桥接、通配导入与再导出、TypeScript 路径别名和自定义 Rust 源码布局仍有
限制，尚未实现 LSP 补充。教学解释已记录的语法与概念，不计算运行时值，也不证明
业务意图。核心分析期间源码保留在本地。

扩展支持 Python、Rust、JavaScript、TypeScript/TSX 和 TOML。它会跳过 LFS 指针、二进制文件、符号链接、子模块及不支持的文件，并说明目录树是否截断以及用量限制。GitHub 匿名 API 请求每个 IP 每小时限 60 次。支持的文件如果已在页面显示，就能就地分析。页面缺少正文时，扩展可以向 GitHub 请求文件。详见[扩展指南](docs/user-guide/browser-extension.md#limits-and-honest-status)。

[基准报告](docs/benchmarks/)区分实测和未验证目标。密度只改变投影，不改变事实；
二维上限为 10,000 节点，Galaxy 最大 2,000 节点并提供设备降级。原生默认扫描预算为
20,000 文件、单文件 2 MiB、总源码 256 MiB、250,000 条提取事实。跨平台和安装
声明以实际验证为准。

原创代码和默认原创知识采用 MPL-2.0，依赖保留各自许可证。参见
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)、
[清单](docs/development/dependency-inventory.json)、
[研究](docs/research/competitive-analysis.md)及
[多尺度阅读调研记录](docs/research/multiscale-reading.md)。未复制受限制的参考源码。
另请阅读 [SECURITY.md](SECURITY.md)、[CONTRIBUTING.md](CONTRIBUTING.md)
和 [SUPPORT.md](SUPPORT.md)。

[指定应用文件的 AGPL 许可选项](APPLICATION-LICENSE.md)
