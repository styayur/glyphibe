# Renaissance 发行验证记录

## 2026.12.0 发行决定与验收矩阵

本版采用 [CalVer](calver.md)，Chrome 数字版本为 `2026.12.0.65535`。正式资产、主线提交与下载校验记录以 [GitHub Release](https://github.com/styayur/glyphibe/releases/tag/v2026.12.0) 为准。跨月须重新定版、构建和验证。

2026 年 12 月 29 日 UTC，仓库所有者批准本次发行采用方案 B。独立人类 R4 审批豁免，由三个独立 AI 分别复审安全、工程和发行供应链。维护者接受下表列明的剩余风险。该决定仅适用于本次发行，不构成人类审查记录，也不豁免 GitHub 保护规则。完整的最终提交和差异摘要在 [PR 81](https://github.com/styayur/glyphibe/pull/81) 合并前记录。

初审范围为 `5eda4ccb9bdc4d85de1f57d7f50be9da09b8a5e2` 至 `6e22a4aa547ad22c779641d26ab92ba5f7adb877`，共 11 次提交、116 个文件。完整二进制差异的 SHA-256 为 `4c7de162e886e8a213dcc50bc3441c0544ebfee5285458d02de075da814e0daf`。原始证据包 SHA-256 为 `dbb5a82cd909144dad4c222e13d97f01e7d05a70bc1bce5bca9f767ef5030871`，已核对 438 项记录。时长、性能和旧安装数据均归属该送审版本。

| 验收项 | 决定与复验方式 |
| --- | --- |
| 凭据与私有缓存 | 授权仅在当前 worker 内存有效。开启缓存须匹配侧栏看到的授权代际，关闭随时允许。批量读取首错中止并发请求。按[受控矩阵](private-repository-validation.md)验证，存储拒绝时仍可能残留磁盘数据。真实凭据和私仓为 `OUT_OF_SCOPE_BY_MAINTAINER`。 |
| SQLite 与桌面 | 两个连接竞争同一空索引时仅允许同一根目录使用。图谱事务提交前观察到取消即回滚，提交完成后桌面加载已提交结果。更换工程时丢弃旧刷新目标。 |
| 供应链 | WASI SDK 解压前核对固定摘要，WASM 按锁文件构建。扩展随附第三方许可正文。对比实际测试目录、许可原件、SPDX、构建回执和下载字节。 |
| 长测 | 桌面 5:02:10.910，完成 74 轮。Chromium 5:02:42.253，切换 8,016 次，恢复 worker 101 次。两端达到维护者要求的连续四小时。原 24 小时任务均在操作间中止并以 1 退出，剩余时长 `WAIVED`。 |
| 内存 | 面板 JS 堆首尾 13.62 和 48.15 MiB，进程组工作集首尾 977.71 和 757.25 MiB。未确认严重泄漏，保留增长趋势供跟踪。 |
| 分发 | 本次 Windows x64 文件未签名，可能遇到发布者或 SmartScreen 警告。校验和不能证明发布者身份。Chrome 扩展解压加载。无商店审核或其他平台桌面支持声明。 |
| 主线与生产 | 依照[发行流程](releasing.md)分别核验主线 CI、安装升级、注释标签、Draft 回读、公开 Latest 和双语站点。最终状态及摘要见发行说明，不能沿用候选构建。 |

在 rc.2 的基础上，私有缓存列表只向设置页提供删除用的键、大小和可见性。读取失败与确认为空分别显示。全部删除使用单个 IndexedDB 事务覆盖两张表，包含孤立正文。重新加载工程时，桌面命令快捷键会定位到进度区，避免对即将替换的符号表执行命令。

## 2026.12.0-rc.2

[该候选](https://github.com/styayur/glyphibe/commit/505b62eb40af764648fa1fd1d60ffe85fea16e71)的 [PR 检查](https://github.com/styayur/glyphibe/actions/runs/52461023928)、[提交构建](https://github.com/styayur/glyphibe/actions/runs/52461019872)及 [CodeQL](https://github.com/styayur/glyphibe/actions/runs/52461020102) 已完成。Chrome 数字版本为 `2026.12.0.20002`。数据、查询、MCP、WASM 和导出接口仍按[各自的兼容规则](calver.md#independent-contracts)演进。

- 后台只在内存授权。Worker 终止、切换账户、Forget 和当前凭据的 401 均使原授权失效。清理失败时可能留有旧数据。详见[状态转换与验证范围](private-repository-validation.md)。
- CLI 与桌面在补全分析和解释后提交一次完整快照。解析缓存按内容复用。取消或无效的补全结果不替换先前图谱。增量关系原型仍不参与生产写入。
- 紧凑专注模式为二维图谱提示预留独立空间，退出时将键盘焦点还给入口。
- 真实私仓和真实账户凭据为 `OUT_OF_SCOPE_BY_MAINTAINER`。使用模拟响应验证权限变化，公开仓库测试只用匿名访问。Windows x64 文件未签名，扩展通过解压加载。
- Windows x64 验收从 v1.4.1 安装开始，原位升级后卸载，再安装并卸载。逐次核验 445 份许可文件及 NSIS 标记差异。公开样例的 SQLite 升级和旧版回读通过三次完整性检查。真实 Chromium 在 20,000 行样例上完成 1,024 次切换，末次采样保留 64 个范围。以上只描述 rc.2 的实际运行。

## rc.1 历史基线

源码标识为 `2026.12.0-rc.1` 时，正式下载仍为 [v1.4.1 Assurance II](https://github.com/styayur/glyphibe/releases/tag/v1.4.1)。[PR 81](https://github.com/styayur/glyphibe/pull/81) 基于 [main 5eda4cc](https://github.com/styayur/glyphibe/commit/5eda4ccb9bdc4d85de1f57d7f50be9da09b8a5e2)，包含 [PR 80](https://github.com/styayur/glyphibe/pull/80) 的原始提交。阅读[升级和回滚指南](calver.md)及[发行门禁](release-gates.md)。

## rc.1 历史复核矩阵

| 优先级 | 复核结论 | 措施及边界 |
| --- | --- | --- |
| P0 | 原有 Forget 拒绝标志和代际检查已存在。所有存储都拒绝变更且恢复后，旧令牌仍可能被再次验证 | 新增写入前拒绝、恢复可写性检查、同意提交标志、立即撤回和真实 worker 中止测试。全拒绝后恢复的残余风险需维护者决策。真实私仓无授权，BLOCKED |
| P0 | 页面已明确私有时，匿名请求仍会查询元数据。旧候选在真实 Chromium 中触发 3 次受控请求 | 文件、整库和流式读取共用前置检查，实测 3 次降至 0 次。已显示的源码继续本地阅读。并发 429 测试使用合成响应，不消耗真实配额 |
| P0 | 旧保护规则未单列扩展、WASM 和 GLib | 保留既有必需检查名，将其改作桌面、扩展、WASM、依赖与 GLib 的汇总检查。关闭所有者自动合并路径。未修改 GitHub 管理规则。独立审查和最终 main 复验仍必需 |
| P1 | 原 IndexedDB 列举会复制正文 | v2 到 v3 单事务逐行拆分，限制 128 项、64 MiB。模拟数据在 Chromium 中验证升级、命中及双表删除。异常关闭时保留回滚路径 |
| P1 | 公开仓库分析达到 60 秒后，曾显示 163 / 468 文件却无法搜索 | 停止网络生产者后保留空闲、已发布的索引。活动中的计算仍受硬超时限制。仅在下一次请求中从已完成的输入重建索引。真实仓库曾在计算中断时二次失败，复测可在 163 / 468 个文件中找到 helpers.py。受控测试只恢复前三项，不纳入中断的第四项 |
| P1 | 旧侧栏的延迟渲染仍把整个图库打入首屏 | 将图谱拆为独立模块，点击时与索引并行启动。通过 CDP 验证初始解析 0 次、打开图谱后 1 次。打包核对 16 个成员及全部正文 |
| P1 | SQLite 全量 JSON 和全图重建仍在热路径 | 减少一次正文复制。本地回放替换 20 个源节点的出边，移除 70 条、新增 102 条，579 条最终关系及双向邻接与重建一致。差异发现仍是全量，实验未接入生产库 |
| P2 | 版本、原生安装与浏览器分发需要同源 | 新增跨清单版本检验、真实 CLI 和 MCP 断言、实测扩展字节比对、双语静态下载页。无签名、商店审核或新平台安装支持声明 |
| P3 | 高倍率、窄屏和图谱密集标签有可读性风险 | 复核 320 像素、200% 字号、中英文和两种主题。修复命令框 Esc 换行。大图标签碰撞及辅助技术人工测试仍需持续验证 |

## 原生界面

下图均为真实进程截图，使用公开 Python 夹具。左列是当时的正式版 v1.4.1，右列是 Renaissance 的 Windows 本地构建。侧栏从原生 SIDE_PANEL 上下文获取，桌面通过 WebView2 打开目录，选中同一个 floor 函数。截图来自开发验证，不充当最终分发包证据。

| v1.4.1 | Renaissance |
| --- | --- |
| ![旧侧栏](../images/renaissance/panel-v141.png) | ![浅色侧栏](../images/renaissance/panel-local.png) |
| ![旧桌面](../images/renaissance/desktop-v141.png) | ![桌面源码和关系](../images/renaissance/desktop-local.png) |

[英文深色](../images/renaissance/panel-en.png) · [200% 文字](../images/renaissance/panel-large.png) · [命令面板](../images/renaissance/commands.png)

## 同机对照

Windows x64 上使用最近秩百分位。每格按 p50 / p95 / 最大值排列，单位为毫秒。新建索引不清除操作系统缓存。浏览器配对使用真实扩展、固定公开内容的受控页面和 Chromium 159.0.8154.6。多个验证进程可能争用机器资源。保留所有尾部样本，单次对照不能证明普遍提速。

| 工作负载 | v1.4.1 | 候选 |
| --- | --- | --- |
| CLI 冷索引，10 轮 | 223.38 / 294.02 / 294.02 | 225.79 / 248.62 / 248.62 |
| CLI 热索引，10 轮 | 176.03 / 183.33 / 183.33 | 174.61 / 182.55 / 182.55 |
| CLI 搜索，10 轮 | 38.58 / 40.83 / 40.83 | 36.47 / 43.57 / 43.57 |
| CLI 单文件更新，10 轮 | 186.29 / 201.96 / 201.96 | 179.38 / 186.38 / 186.38 |
| WASM 查询，96 对 | 0.19 / 1.79 / 6.06 | 0.19 / 1.93 / 6.12 |
| 侧栏首个答案，30 对 | 188.4 / 344.5 / 549.0 | 184.5 / 339.2 / 478.1 |
| 首次图谱，30 对 | 263.0 / 1187.8 / 1307.2 | 243.1 / 1115.5 / 1161.6 |

[本地 CLI](../benchmarks/renaissance/cli-gnu.json) 的候选使用 GNU 优化构建，旧版为已发布 MSVC。v1.4.1 创建的 SQLite 库由两版相互读取，三次完整性检查均为 ok，升级前后 163 节点和 547 条关系一致。[WASM 配对](../benchmarks/renaissance/wasm.json) 逐项比较完整答案。浏览器保留[拆分前](../benchmarks/renaissance/browser-before-split.json)、[串行加载](../benchmarks/renaissance/browser-serial.json)和[并行加载](../benchmarks/renaissance/browser-parallel.json)三个批次。串行加载曾使首次图谱中位数从 203.8 增至 469.9 毫秒，随后改为点击时并行请求。并行批次回收后 JS 堆中位数从 3,890,072 增至 3,912,552 字节。

[内存观测](../benchmarks/renaissance/residency.json) 覆盖 20,000 行、1,024 次范围切换和 33 个采样点。单个学习 worker、最多 64 个范围，浏览器进程组工作集首尾为 910,770,176 和 1,000,845,312 字节。该批次发生于分包前，不据此宣称长期无泄漏。另见[阅读耗时](../benchmarks/renaissance/reader.json)与[公开网络请求](../benchmarks/renaissance/public-network.json)。

## 发行约束

[首轮 CI](https://github.com/styayur/glyphibe/actions/runs/52444124350) 暴露类型和旧选择器问题。[第二轮](https://github.com/styayur/glyphibe/actions/runs/52444661704) 仍将旧版本号写死在测试中。[第三轮](https://github.com/styayur/glyphibe/actions/runs/52445432944) 生成中间候选并通过 Windows 作业。中间构建的 14 项扩展不能替代新 16 项构建。[后续 macOS 检查](https://github.com/styayur/glyphibe/actions/runs/52448275706) 在系统临时目录的符号链接处失败。只解析测试夹具的临时根目录后，[macOS 作业](https://github.com/styayur/glyphibe/actions/runs/52449325389) 通过两种 MCP 模式。产品路径拒绝规则保持不变。旧失败、授权不足和未完成的审查不得用后续单项成功覆盖。

该阶段的 Windows x64 目标为 NSIS、便携版和 CLI。Linux 和 macOS 仅有无界面验证路径，桌面需单独处理系统库、签名、公证和真实设备。ARM64 还需目标依赖、原生工具链、运行时与升级测试。Chrome Web Store 和 Edge Add-ons 需要各自的开发者身份、权限披露、隐私说明和审核。[中英文站点模板](../../website/index.html)保留前版链接。发布时用已核验的正式资产生成站点。
