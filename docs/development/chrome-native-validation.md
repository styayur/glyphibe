# v1.3.1 Chrome native validation

Conclusion: the packaged extension was verified in Playwright Chromium 159 with
the side-panel document opened as an extension tab. The branded Chrome native
side panel was **not** executed, so this is not a native side-panel pass.

## Environment

| Item | Value |
| --- | --- |
| Host | Windows 10.0.26300, x64 |
| Branded Chrome | 159.0.8154.58, isolated temporary profile |
| Playwright Chromium | 159 (revision 1255), headed, temporary profile |
| Extension | `apps/extension/dist`, WASM kernel 6,468,691 bytes |
| Fixture | `https://github.com/styayur/glyphibe/blob/main/tests/fixtures/python/main.py` |
| Date | 2026-12-11 |

The E2E fixture creates a fresh `mkdtemp` profile and passes
`--disable-extensions-except` and `--load-extension`. It removes the profile
after the run. No daily browser profile or preference was touched.

## Branded Chrome probe

```sh
GLYPHIBE_BROWSER_CHANNEL=chrome npm run test:e2e --prefix apps/extension -- \
  -g "settings expose the packaged version"
```

Observed: `TimeoutError: browserContext.waitForEvent: Timeout 30000ms exceeded
while waiting for event "serviceworker"`. Chrome 159 did not start the
extension's service worker from `--load-extension`, consistent with the
documented Chrome 137+ removal of command-line extension loading. Chrome does
not expose automation for loading an unpacked extension into the native side
panel. This probe is `FAILED` as an automation route, not a product failure.

## Packaged extension in Playwright Chromium

```sh
npm run test:e2e --prefix apps/extension
```

Observed: `4 passed, 6 skipped` in 23.4 s:

| Scenario | Result |
| --- | --- |
| Select `calculate`; token explanation, depth 3, token → line → block → token, Source highlight, Structure search, Trace, Learn | Pass (7.9 s) |
| Turbo tree → blob navigation without a document reload | Pass (6.8 s) |
| Offline repository fetch shows a retryable error | Pass (4.0 s) |
| Settings shows `Glyphibe 1.3.1` | Pass (0.9 s) |
| Repository analysis cancel/resume | Skipped: requires `GLYPHIBE_REPO_E2E=1` and API quota |
| Token mode outside the DOM | Skipped: requires `GLYPHIBE_TEST_PAT` |
| Deny private repository without authorization | Skipped: requires `GLYPHIBE_PRIVATE_REPO` |
| Authorized private repository, session-only cache | Skipped: requires both credentials |
| Exhausted anonymous quota | Skipped: requires `GLYPHIBE_RATE_E2E=1` and an exhausted quota |

The run also counted a sixth skipped test. The
[v1.3.1 timing scenario](https://github.com/styayur/glyphibe/blob/1aead6eeb1935905b677132362397f66d436fe53/apps/extension/tests/e2e/performance.spec.ts#L17-L18)
requires `GLYPHIBE_PERF_E2E=1` and runs separately from the nine interactions above.

These results cover the packaged panel document and content script on a live
GitHub page. The native side panel was outside this run.

## GitHub native interaction compatibility

| Interaction | Status |
| --- | --- |
| Source click highlights the exact lines | `VERIFIED` in Playwright Chromium (`.glyphibe-flash` present) |
| Text copy and paste | `NOT_EXECUTED` |
| Double-click word selection | `NOT_EXECUTED` |
| Line-number click and link | `NOT_EXECUTED` |
| GitHub native links (blob, blame, history) | `NOT_EXECUTED` |
| Source scrolling and selection preservation | `NOT_EXECUTED` |
| Keyboard navigation in the page | `NOT_EXECUTED` |
| Switching the side panel after selecting text | `NOT_EXECUTED` |

The content script only reads known code rows and adds a transient highlight; it
does not replace page HTML, block events or rewrite links. That is
`CODE_REVIEWED`, not an interaction test.

## Manual native checklist (not executed)

1. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**
   and select `apps/extension/dist`.
2. Open the public fixture, select `calculate`, then open the side panel from the
   toolbar. Confirm the panel is the native side panel, not a tab.
3. In the page, verify copy, double-click selection, line-number link, GitHub
   links, scrolling and keyboard selection still behave normally.
4. Switch token → line → block → token and confirm the source highlight tracks
   the same snapshot.
5. Record the Chrome version, extension version and each observed result here
   before claiming a native pass.

## Status

| Gate | Status |
| --- | --- |
| Packaged extension in Chromium, live GitHub | `VERIFIED` (4/4 non-gated scenarios) |
| Branded Chrome loads extension via command line | `FAILED` as an automation route; observed timeout |
| Native side panel in branded Chrome | `NOT_EXECUTED` |
| Native copy/link/line/scroll compatibility | `NOT_EXECUTED` |
