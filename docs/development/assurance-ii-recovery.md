# Assurance II protected reversal

**Release hold.** This intermediate checkout restores the application and Rust
trees from `b9f850f` for independent review of the full [#68](https://github.com/styayur/glyphibe/pull/68)
change. The version fields return to 1.4.0 temporarily. Do not tag, install or
distribute this tree. Use synthetic credentials and public fixtures only.
The existing 1.4.0 tag and assets stay untouched.

The base is [#70](https://github.com/styayur/glyphibe/pull/70) at `ddac25e`.
Its auto-merge exclusions and [release hold](v1.4.1-acceptance.md) remain in
force. The reversal keeps [#67](https://github.com/styayur/glyphibe/pull/67),
the benchmark samples, scripts, screenshots and incident history. The earlier
[audit results](https://github.com/styayur/glyphibe/tree/ddac25e035e7097cf859162d11f30f61e3919d67/docs/development/audits)
remain attached to their original inputs.

## Regression checks

The pre-change test suite has different coverage. A green run of that suite
cannot clear these release blockers. On Windows, the original #68 probes
against the rebuilt reversal at `d79568c` gave these results.

| Probe | Result | First observation |
| --- | --- | --- |
| Cold worker, credential replacement | FAIL | The event sequence omitted the clear step before saving. |
| Synthetic API requests | FAIL | The mock rejected initial validation. The stale response and forget assertions were never reached. |
| Bilingual keyboard navigation | FAIL | The Chinese language button lacked pressed state. Later assertions were never reached. |

The [replay files](../benchmarks/assurance-141-replay/) preserve the five
changed test sources byte for byte from `ddac25e`. To repeat the comparison
in a disposable checkout, copy the startup file to
`apps/extension/tests/startup.test.ts` and the four specs to
`apps/extension/tests/e2e/`, dropping only the final `.txt` suffix. Build
the checkout's browser WASM and extension before running the probes.

```sh
npm test --prefix apps/extension -- tests/startup.test.ts
npm run test:e2e --prefix apps/extension -- assurance.spec.ts
```

## Inventory and next review

[Attempt 1](https://github.com/styayur/glyphibe/actions/runs/50008689006/attempts/1)
hit GitHub rate limits during license retrieval. Only the
[successful retry](https://github.com/styayur/glyphibe/actions/runs/50008689006/attempts/2)
on the same revision supplied the 790-package ledger, SPDX and six audit
results. Artifact `17094573109` had SHA-256
`4a14804a5f3aa33e9f9c2ea6db1a63b7814acf0bcff3eea3e4f3c58c3b7b6853`.
All manifest and lock hashes matched the reversal. The license texts and
notices matched the checkout.

Only after a maintainer reviews and lands this reversal through a protected
PR can the implementation be resubmitted against the actual merged base.
Restore all tests in the active suites, refresh the ledger, and require
fresh human review and separate R4 authorization on the new diff. Keep all
three releases on hold through this process. Repeat product, security,
native installation and upgrade checks on each final release revision and
verify the published assets before advancing to the next version.
