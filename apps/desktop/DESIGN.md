# Glyphibe desktop design

The product is a code-comprehension instrument. The graph is the main working surface; every overlay earns its space through navigation, evidence or teaching.

The [shared tokens](../design/tokens.css) define both themes. Dark mode uses
`#181b1e` for the background, `#202429` for panels and `#edf0ef` for text.
Relations use `#87afda` and warnings use `#ffcb86`. Light mode uses a pale
background and dark text. Segoe UI Variable and local fallback fonts keep the
interface usable offline. Source and exact symbols use a monospace face.

Layout: full viewport canvas, native-feeling narrow title strip, top-center graph-mode island, left search/navigation island, bottom granularity controls, contextual right evidence/teaching panel. Text and forms align left. Overlay glass can be disabled; pinning disables pointer-out auto collapse. Focus mode hides all islands except a recovery button.

```
 title / repository / open / focus
             mode island
 search |          graph          | evidence
 tools  |      shared selection   | lesson
           granularity / density
```

Keep the graph visible while users inspect evidence. Use color to distinguish entity families and relationships. Native Mica is attempted on supported Windows builds and an opaque fallback remains usable. Reduced motion disables camera animation and force warm-up movement.

Accessibility: visible focus, labels for every control, searchable keyboard-operable entity list as a canvas alternative, readable contrast, explicit uncertainty and stale evidence, Escape/F focus controls, theme and opacity toggles. Imported graph content is untrusted text and never rendered as HTML.
