# Read from a word to the surrounding system

Try [lines 31–35 of the Python example](https://github.com/styayur/glyphibe/blob/1ddbf69e2f73876f7ef725ca269ffca5b43b0025/tests/fixtures/python/main.py#L31-L35). The function starts with `result = 0`, loops over `values`, passes the current result and `double(item)` into `h.add`, then returns `result`. The names alone cannot prove what the imported functions do. Follow their definitions to check.

| Scale | What to look for |
| --- | --- |
| Token | Select `return` for a definition, its use in this function and a separately labeled example. For a resolved name, follow the definition. |
| Line | Select a calculation. Follow the observed reads, writes and calls. For several lines, check the operations in source order. A longer statement can continue on either side of a line break. |
| Block | Look for parameters, possible results, conditions and loops. The list describes possible paths. No execution took place. |
| File | Find top-level declarations, imports and explicit exports. TOML uses tables and fields. Counts refer to the available outline. |
| Architecture | Follow outgoing module references from the current path. Request wider analysis for more context. A cluster alone cannot establish a business boundary. |

## Pick a depth

**Meaning (看懂)** gives the main behavior. **Syntax (语法)** explains the form used here. **Mechanism (机制)** examines data, binding or control. **Design (设计)** suggests constraints and alternatives you can check. It cannot establish the author's intent. New readers start at Meaning. A saved level from 1 to 4 takes precedence. Switch with arrow keys within a group or use the depth shortcuts 1–4.

For example, in `total += price * quantity`, first read the product and the update to `total`. Check the operator next. Python may use an in-place method. JavaScript addition can involve string concatenation. Look for type evidence before assuming arithmetic. Inspect other uses before changing the operation.

## Check the evidence

**Source** highlights the physical lines on GitHub. Expand the evidence for an extract. Code in an illustrative example is original teaching material, separate from the repository. A term opens a short definition. Continue to its learning path for prerequisite concepts, questions, hints, answers and review. You can return to the current explanation without completing an exercise.

A scope is where a name is accessible. A reference is a place using that name. A parameter is an input declared by a function. Its return value is the result the caller receives. Control flow describes possible paths, data flow follows values from origin to use, and a dependency is something the code relies on.

## Limits and settings

Glyphibe reads Python, Rust, JavaScript, TypeScript, TSX and TOML. A partial page, a missing binding or a limit on analysis leaves uncertainty. Check the warning before relying on a result. Information and settings (ⓘ) contains the full details, language and light, dark or system theme. Selecting a different object refreshes the explanation. Changing pages discards stale evidence.

## Privacy

The extension analyzes code in a local WebAssembly worker. It does not upload
source or send telemetry. You can read text already visible on a GitHub page
without authorizing repository access.

In Renaissance, analyzing a private repository requires a read-only token.
The service worker keeps the token in memory only. If the worker restarts,
authorize again and choose whether to enable private caching. A cleanup failure
can leave readable data on disk. Stop reading private sources and follow the
[cleanup instructions](browser-extension.md#privacy-and-caching) if you see a warning.

## Honest limits

- Static syntax and lexical resolution only; no compiler IR or runtime tracing.
- Cross-file references depend on resolvable imports and unique declarations.
- Macros, reflection, dynamic property access and prototype changes stay
  unresolved and are described as such.
- Large files are bounded; omitted lines and projections are disclosed, never
  silently filled.
- The authored evaluation corpus measures the documented v1.3.0 behavior. It is
  not a third-party accuracy benchmark.
