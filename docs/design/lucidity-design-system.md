# Glyphibe reading surfaces

## Renaissance

Use [shared tokens](../../apps/design/tokens.css) for text, surfaces, relation and evidence colors, typography, focus and motion. Light is the first-run default. A system preference follows changes while the app is open. Localized labels and code paths must wrap or expose their full value. Keep semantic disclosure controls, replace their markers with chevrons, and honor reduced motion.

The [shared command dialog](../../apps/design/commands.ts) uses a native modal, a labelled combobox and a listbox. Ctrl+K or ⌘K opens it. During a desktop scan the shortcut focuses progress instead. Arrow keys change the active option. Enter runs the selection and Escape dismisses the modal. Insert project, filename and symbol labels as text. Close the dialog if a project or account changes.

Keep source and its evidence together. The side panel opens the graph renderer only on explicit request. On desktop, adjustable rails leave the central canvas for the current question. Use the command menu to return to a symbol or change density. The ⓘ control groups language, theme, version and diagnostics. Verify native surfaces separately from document tests.

## Lucidity side panel (v1.3.4)

The rest of this document describes the earlier Lucidity layout. In
Renaissance, first launch uses light mode. Choose **System** to follow
the operating system.

A reader who selects a name should see its meaning and the role it plays in this code without opening another control. The GitHub file is the source of truth. A small excerpt is available when the reader wants to check the evidence without losing their place.

### Reading sequence

1. The header identifies the file and offers one **Information and settings** button. Its accessible name is localized. The path wraps within two lines and its full value is available on hover.
2. The five scale choices stay in the same order. The active scale has a visible underline and a checked radio state. A location and **Source** link connect the explanation to GitHub.
3. The subject and answer come before the depth selector, context, terms and evidence. Incomplete evidence, ambiguous selections, language-specific uncertainty and budget limits remain visible. The reader can choose another depth without resubmitting the range.
4. Suggested actions depend on the subject. A variable can lead to its definition and references. A function can lead to caller and callee lists. A configuration entry leads to its table. A second group, **Explore further**, holds file search, wider relationship queries, knowledge search and repository indexing.
5. If the page has no selection or line anchor, the inclusive range form opens automatically. **Choose lines** reopens it after a successful read. Invalid ranges and source failures are visible in the reader.

The evidence control renders at most six lines from the selected span and points to the original source. Only opening the control allocates the preview. An original example appears under its own label, outside the evidence. Diagnostic counters, raw IDs, supported syntax, cache state and timings live in the information view.

### Five reading forms

| Scale | Primary presentation | Next step |
| --- | --- | --- |
| Token / 词 | Dictionary entry, role, contextual use and an example when available | Follow the definition, inspect nearby uses or read the enclosing block |
| Line / 行 | The operation and clickable read, write, operator and call spans | Inspect a word or highlight its source. A multi-line range lists operations in source order with a separate operand list |
| Block / 代码块 | Inputs and possible outputs, then the main steps and branches | Follow a call or examine possible effects of a change |
| File / 文件 | A navigable outline of declarations, exports and imports. In TOML, tables group their typed entries | Open a declaration or the selected configuration table |
| Architecture / 架构 | References from this file. An explicitly requested graph can add direct incoming and outgoing relationships | Investigate dependencies and request wider coverage if needed |

The compiler and runtime may have more information than the analysis. Source order describes the reading order. A conditional or loop denotes possible paths. A static relationship does not imply that a call took place. A cluster only groups connected items. A TOML command remains data.

### Language and interaction

| English | 中文 | Convention |
| --- | --- | --- |
| Meaning | 看懂 | D1 gives the main operation and any essential qualification |
| Syntax | 语法 | D2 describes the specific language form |
| Mechanism | 机制 | D3 follows bindings, inputs, outputs or possible paths |
| Design | 设计 | D4 explains a constraint or trade-off supported by this context |
| Read / Write / Read & write | 读取 / 写入 / 读写 | Each action has a text label as well as color |
| Call / Input / Output | 调用 / 输入 / 输出 | Inputs and possible outputs use distinct labels |
| Definition / References | 定义 / 引用位置 | Show locations only when the resolver provides evidence |
| Scope / Parameter / Dependency | 作用域 / 参数 / 依赖 | The local registry supplies definitions in the selected language |
| Source evidence / Illustrative example | 源码证据 / 示例（非实际源码） | Keep source and teaching examples separate |

Use the kernel's chosen language for explanations and concept descriptions. The UI maps known enum values in [reader.ts](../../apps/extension/src/panel/reader.ts) and labels in [i18n.ts](../../apps/extension/src/shared/i18n.ts). Leave identifiers, operators, paths and literal values intact. Unknown operations and inaccessible evidence must be identified. Raw technical terms can be inspected in the information view.

In Lucidity the panel followed the system appearance by default. A stored light or dark preference overrode that default. At a 16 px root size, body text is 14.5 px with 1.58 line spacing, the answer is 15.2 px, the title is 18.4 px and supporting labels are about 13 px. Text sizes use rem units. Paths and long identifiers wrap. Source excerpts have independent horizontal scrolling. Action labels, focus outlines and selection indicators remain meaningful without the accent color. Motion respects reduced-motion preferences.

Use Tab to enter a radio group, arrow keys to move, and Home or End to jump to an edge. Keys 1–4 switch depth in the reader outside editable controls. Escape leaves the information view or returns from a secondary reading task. Repeated selections reset the reading position without changing the stored depth.

### Verification boundaries

The [reader tests](../../apps/extension/tests/reader.test.ts) check explicit-depth migration, escaping, retained coordinates, localized vocabulary, fallback rendering and role-dependent actions. The [packaged browser tasks](../../apps/extension/tests/e2e/lucidity.spec.ts) exercise the UI against controlled source pages. A Chrome side-panel document opened in a tab measures that document only. Native Chrome validation and human comprehension require separate evidence. See the [acceptance record](../development/v1.3.4-acceptance.md).
