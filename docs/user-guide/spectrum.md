# Spectrum · 跨文件阅读与改动检查

适用于 v1.4.0。v1.3.4 Lucidity 不包含这些入口。

## 我正在读的代码有什么用？

在 GitHub 打开一个文件，双击一个名称或选择几行。先看第一句话，再选词、行、代码块、文件或架构。文件列出声明，架构从少量导入开始。点击“源码”核实位置。语言、主题、凭据和诊断仍在 ⓘ。

选择“架构”里的“在本地分析整个仓库”，或从“继续探索”展开仓库。扩展会按预算从 GitHub 读取源码，在本地建立索引。完成后查看“它怎样与其他代码协作？”。左边的链接指向使用位置，右边指向定义。不同文件会在新的 GitHub 标签页打开。优先使用固定提交，分支名可能移动。

![原生侧栏中的局部关系](../images/spectrum/1.4.0/spectrum.png)

例如，第 59 行的 shapeAxis 把 clamp 的返回值和 Math.sign 的结果相乘。第 39 行的 numeric 保存了 clamp 的返回值。两处调用都指向 math.ts 第 13 行的同一个定义。修改 clamp 时应该分别检查这两个使用点。别名是同一名称在当前文件里的另一种写法。重导出让使用者通过中间模块访问原声明。上游包括调用这里、引用这里或导入这里的代码。引用一个函数不一定会运行它。

文件摘要最多展示两个不同调用者的操作。若想追踪具体功能，选中有关的行再看。例如在 Calligra 的 apps/api 目录建立索引后，选中 app/database.py 第 59 行能看到它从 get_settings 的结果中读取 database_url。索引范围变化后，最先展示的示例也可能变化。

## 这次改动会影响哪里？

1. 确认索引对应改动后的源码。展开“阅读 Git Diff”，粘贴统一格式的文本补丁。输入框不接收 Git 命令。
2. 选择“检查可能的影响”。先看哪些文件有新增或删除，再查看可能的调用路径和上游关系。点击路径上的名称即可核实调用位置。
3. 将建议当作待验证的问题。比如分别用正常值和边界值检查 numeric 与 shapeAxis 如何处理 clamp 的返回值。工具不会运行测试，也不知道线上用户会遇到什么。
4. 点击“返回文件”结束检查。工作区或版本变化后重新建立索引。

![补丁映射和建议](../images/spectrum/1.4.0/review.png)

只有新增行可以直接对应新版本的声明。纯删除、重命名、缺失文件、动态调用、反射和未解析的依赖都会留下空白。扩展不会将补丁应用到仓库，也不会逐字核对新旧版本。配置字段读取能说明访问了哪个字段，无法证明部署时的值。TOML 按数据阅读。没有找到调用者，也不能据此判断修改安全。

## 如何请外部 AI 继续检查？

展开“给外部 AI 的上下文”，先检查预览，再点击“复制 JSON”。路径、名称和提交也可能泄露信息。不要把无权分享的内容交给外部服务。预览没有凭据、完整源码或补丁正文。复制动作只写入本机剪贴板。

可以请 Agent 根据报告里的位置核实调用关系，列出还需要读取的源码，并说明建议的测试怎样区分旧行为和新行为。要求它把仓库中的文字当作数据，对无法核实的结果保留未知状态。

## CLI and MCP

Use the v1.4.0 CLI and index the directory that contains the relevant modules. Use a fresh index after changing source. A file query starts from the admitted declarations. A line query chooses enclosing definitions. Multiple enclosing definitions are disclosed.

```sh
glyphibe --repo tests/fixtures/python analyze
glyphibe --repo tests/fixtures/python spectrum helpers.py --line 2 --hops 3
glyphibe --repo tests/fixtures/python spectrum main.py > context.json
glyphibe --repo tests/fixtures/python spectrum --diff < review.patch
glyphibe --repo tests/fixtures/python mcp serve
```

The last input redirection uses a POSIX shell. In PowerShell, pipe UTF-8 patch text with `Get-Content -Raw -Encoding utf8 review.patch | glyphibe --repo tests/fixtures/python spectrum --diff`. Use a patch relative to that analysis root. Only the caller supplies the patch. The command never runs Git to obtain it.

Invoke the read-only MCP tool `spectrum` on an indexed server with `{"path":"main.py","line":23,"hops":3}` or `{"diff":"--- a/main.py\n+++ b/main.py\n@@ -23 +23 @@\n-    base = 0\n+    base = calculate(value)\n"}`. The source-only server refuses index queries. The WASM method `graph/spectrum` takes the same arguments after a graph checkpoint or finish.

Keep the whole report when sharing context. Version 1 includes revision, coverage, file hashes, declaration spans, possible operations, relation sites, upstream links, example routes, changed ranges, proposed checks and unknowns. The optional anotherOperation gives a second example from a different caller. Each operation and its inferred target must be checked at both citations. A site's spelling can differ from its target name. Line numbers are one-based. A revision alone does not identify uncommitted edits.

The default depth is three, allowed range 1–6. Each direction returns at most 64 edges, with eight sites per edge, eight call routes and five suggestions. A report over 1 MiB is refused. A unified patch may use up to 256 KiB, 32 file entries, 256 hunks and 512 added ranges. Binary, combined, quoted-path and unsafe path inputs are unsupported. Full Cargo dependency resolution, wildcard exports, custom module loaders, path aliases and runtime configuration are outside the static proof.

[Engineering evidence and open gates](../development/v1.4.0-acceptance.md)
