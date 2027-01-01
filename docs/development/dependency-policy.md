# Dependency evidence and release policy

Research date: 2026-10-27. Dependency evidence refreshed on 2026-10-28 and
again on 2026-12-11 for the v1.3.0 lockfile and security ledgers. A successful
compiler or audit process exit code is not a license opinion or proof of absence
of vulnerabilities.

## Scope and reproducibility

`scripts/audit-dependencies.py` uses Python's standard library and Cargo's
`metadata --locked --format-version 1` for both workspace entry points without
a target filter. It reads the active workspace lockfile, then inventories every
entry in the desktop npm lockfile, including optional platform packages and
build tools. The checker also reads the extension lockfile. Each extension
runtime package must match the audited version and archive integrity and
have at least one notice. Disabled Cargo features are not claimed to ship.
Dependency edges and package checksums are exported as SPDX 2.3 JSON. Internal
absolute source/cache paths are excluded from published reports.

Follow the [refresh instructions](dependency-refresh.md) to install the locked
desktop dependencies and check the Rust backports before collecting notices.

```text
python scripts/test-audit-dependencies.py
python scripts/audit-dependencies.py --fetch-missing-license-texts
python scripts/audit-dependencies.py --check
```

The refresh command may download locked package sources via Cargo, inspect
integrity-verified npm archives, and retrieve omitted notice files at an
immutable published VCS commit. It never installs packages, runs package
scripts, extracts archive members into the source tree, or executes downloaded
content. `--offline` disables remote recovery. `--check` verifies the committed
inventory against current manifest/lockfile hashes, SPDX policy and every preserved
notice hash without changing files. Missing notices, unknown/restricted license
expressions and stale inventories cause failure.

Manifest and lock hashes normalize CRLF to LF to remain stable across Git
checkouts on Windows and Unix. Original notice files retain exact byte hashes;
Git attributes disable text conversion for those files. Generation aborts if
dependency inputs change during collection.

Artifacts:

- [dependency-inventory.json](dependency-inventory.json): versions, scope,
  platform predicates, declared/selected licenses, checksums, source provenance
  and unresolved failures.
- [dependencies.spdx.json](dependencies.spdx.json): machine-readable package
  identities and dependency relationships.
- [THIRD_PARTY_NOTICES](../../THIRD_PARTY_NOTICES): per-package source and
  preserved notice locations.
- `third-party/licenses/`: exact collected license/NOTICE text, deduplicated by
  SHA-256 while retaining each package's original source location.

The final local refresh for the v1.3.0 extension and frontend dependency
updates contains **790 packages (528 Cargo, 262 npm), 432 referenced notice
texts, and zero unknown/disallowed license or missing-notice failures**. The
referenced text occupies 1,447,635 bytes. `--check` passed against the final input hashes. These
figures describe this dependency snapshot and must be regenerated after changes.
The v1.3.0 lockfile selected `serde_json` 1.0.157 and `serde` 1.0.230 after advisory
and yanked-release checks rejected the earlier versions; the notice and SPDX
inventories were regenerated rather than keeping stale hashes.

Some upstream packages omit a file named LICENSE. Recovery is recorded rather
than hidden: original AUTHORS files and complete license comments are retained;
Cargo omissions can use the published immutable VCS commit; explicit README
copyright/license declarations and the MPL Exhibit A header are paired with
canonical SPDX terms. Canonical terms are labeled as supplements, not invented
upstream files. Reviewed generated native wrapper families require an exact
parent optional-dependency release pin and identical declared licenses; generic
dependency license inheritance is prohibited. Rolldown's bundled
THIRD-PARTY-LICENSE is retained with its native wrappers. These recovery methods
do not import implementation code or change an upstream license.

## License decisions

The parser accepts SPDX AND/OR/WITH/parentheses and explicitly records Cargo's
legacy slash-to-OR normalization. An OR branch must have a permitted option;
every member of an AND expression must be permitted. Unknown atoms and
noncommercial licenses fail closed. Only the Apache-2.0 LLVM exception is
currently accepted. A package name containing MIT does not satisfy the policy.

The allowlist covers the resolved permissive license families, MPL-2.0,
Unicode data, Python-2.0, CDLA-Permissive-2.0 and CC-BY-4.0. Their obligations
remain distinct. Preserve copyright and license notices; preserve Apache
NOTICE material and patent terms where applicable; retain Unicode/data license
texts; retain creator/source attribution for CC-BY-4.0; make covered MPL source
and modifications available to recipients. Choosing MIT from a valid OR
expression does not choose a stronger copyleft alternative. No GPL/LGPL-only,
noncommercial, proprietary, missing or invented license is automatically
approved.

This follows Mozilla's description of [MPL file-level obligations and source
availability](https://www.mozilla.org/en-US/MPL/2.0/FAQ/), the [SPDX expression
identifiers](https://spdx.org/licenses/), and the actual distributed terms of
[CDLA-Permissive-2.0](https://spdx.org/licenses/CDLA-Permissive-2.0.html),
[Python-2.0](https://spdx.org/licenses/Python-2.0.html), and
[CC-BY-4.0](https://spdx.org/licenses/CC-BY-4.0.html). The policy is an engineering
filter and evidence collector. It does not establish a blanket compatibility
claim: release review must inspect embedded notices, per-file exceptions and
actual bundled binaries. Package-manager metadata does not expose all libraries
inside a prebuilt tool binary. The inventory distinguishes build/dev tools from
the product's actual binary composition.

The default knowledge registry is separate: every original concept and pattern
records MPL-2.0 authorship and reference-only sources. Imported remote knowledge
remains untrusted local-only data pending document-specific license review.

## Vulnerability evidence by target

`cargo audit 0.22.2` supports `--target-os` and `--target-arch`, but those options
filter advisory metadata, not the workspace's target-specific dependency graph.
Checking an all-target lockfile with `--target-os windows` therefore does not
establish which crates enter a Windows executable.

`scripts/audit-target-dependencies.py` asks Cargo for a platform-filtered graph,
walks normal/build edges from the named package, and creates a temporary lockfile
preserving exact versions, sources and checksums. It then runs
`cargo audit --deny warnings` on that closure with no advisory ignore list.
Development-only edges are excluded from this shipping-graph check and remain
visible in the full dependency inventory. This is a dependency applicability
check, not a successful cross-platform build claim.

The [policy tests](../../scripts/test-audit-dependencies.py) cover vendored
sources, unknown local dependencies, modified or missing notices, SPDX
expressions, source and host restrictions, line endings and license text
embedded in package archives. Run them directly as shown above or with
`python -m unittest discover -s tests -p test_dependency_policy.py`.

```text
python scripts/audit-target-dependencies.py --package glyphibe-desktop --target x86_64-pc-windows-msvc --output artifacts/audit-desktop-windows.json
python scripts/audit-target-dependencies.py --package glyphibe-cli --target x86_64-pc-windows-msvc --output artifacts/audit-cli-windows.json
python scripts/audit-target-dependencies.py --package glyphibe-cli --target x86_64-unknown-linux-gnu --output artifacts/audit-cli-linux.json
python scripts/audit-target-dependencies.py --package glyphibe-cli --target x86_64-apple-darwin --output artifacts/audit-cli-macos.json
```

### Hosted refresh on 2027-01-01

The [inventory run](https://github.com/styayur/glyphibe/actions/runs/53129160360)
used the inputs from [5fb1589](https://github.com/styayur/glyphibe/commit/5fb15890e41f81128773ea83fe09202d1a139b3d).
Its 789 package records and 432 original notice texts match the committed
inventory. All six [audit commands](audits/audit-refresh.json) exited with
code 0. The [desktop npm report](audits/npm-audit.json) lists no advisories.
The extension runs its own npm audit in regular CI.

The [full Cargo report](audits/cargo-audit.json) covers 538 entries against
1,726 advisories. It lists no vulnerabilities and **three warnings**.
`chrono` 0.4.46 and `proc-macro-error` 1.0.4 are unmaintained. The registry
has also yanked `field-offset` 0.3.6, a dependency of `gtk` 0.18.2 in
[Cargo.lock](../../Cargo.lock). Review that dependency before expanding
desktop support. None of these three packages appear in the four audited
normal/build graphs. All four reported zero vulnerabilities and zero
warnings.

| x86_64 target | Packages |
| --- | ---: |
| [Windows desktop](audits/audit-desktop-windows.json) | 253 |
| [Windows CLI](audits/audit-cli-windows.json) | 210 |
| [Linux CLI](audits/audit-cli-linux.json) | 200 |
| [macOS CLI](audits/audit-cli-macos.json) | 201 |

### Local results on 2026-12-11

The following checks used RustSec database commit
`b6bd079d7ce4e1ea314929f0f34728f9a4bef488` (1,640 advisories).

| Selected graph | Packages | Vulnerabilities | Warnings | Result |
| --- | ---: | ---: | ---: | --- |
| Windows x64 desktop | 254 | 0 | 0 | Passed |
| Windows x64 CLI | 205 | 0 | 0 | Passed |
| Linux x64 CLI | 195 | 0 | 0 | Passed |
| macOS x64 CLI | 196 | 0 | 0 | Passed |

The [audit index](audits/audit-refresh.json) identifies the inputs to the
checked-in reports. Compare them with the manifests and locks under review
before using a result. The regular [CI job](../../.github/workflows/ci.yml)
checks the full Cargo workspace, the Windows desktop, the Linux CLI and
desktop npm dependencies. The [full refresh](../../scripts/refresh-security-audits.py)
also checks the Windows and macOS CLI targets.

The all-target audit on 2026-12-11 reported zero vulnerabilities
and **two informational warnings**.

- [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html):
  `chrono` is unmaintained with no patched release. The complete lockfile retains
  an inactive optional compatibility edge from the vendored rmcp SDK; the actual
  normal/build target closures exclude it and pass `cargo audit --deny warnings`.
  The bounded source backport and its regression oracle are documented in
  [chrono-audit-blocker.md](chrono-audit-blocker.md).
- [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html):
  `proc-macro-error` is unmaintained and has no patched release. It is pulled
  through the Linux GTK desktop dependency chain, not the four selected graphs.

GLib [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html)
is addressed by the reviewed source backport in `vendor/glib` (0.18.5 plus the
upstream mutability fix), bound by provenance hashes and exercised by the Linux
GLib regression job. This is a verified patch to the GTK3 dependency, not a
version spoof, audit ignore or general claim that upstream published a fixed
GTK3 release. The Windows and CLI graph results do not by themselves establish
Linux desktop support; a Linux desktop support claim still needs its own
verification.

An initial frontend audit found two critical and one moderate advisory in the
Vitest 3 toolchain. After updating to Vitest 5/Vite 8, a fresh local npm audit
returned **zero advisories** and exit code 0 again on 2026-10-28; the refreshed
2026-12-11 ledger also reports zero. The current npm report, not this historical
observation, determines its gate.
No vulnerability warning is converted into a successful compatibility statement
merely because the default audit command returned zero.

The Cargo/npm inventory is supplemented by [PLATFORM_NOTICES](../../PLATFORM_NOTICES)
and the [native packaging inventory](native-packaging-inventory.json). The latter
records the actual Rust distribution, NSIS compressor, Tauri installer plugin
and Microsoft WebView2 loader used by the Windows package. Ten original upstream
notice files are retained separately under `third-party/toolchain-licenses/`;
`python scripts/audit-native-notices.py` verifies their exact bytes and reviewed
configuration without downloading or running analyzed code. See
[ADR 0003](../adr/0003-native-packaging.md) for scope and the prebuilt plugin's
explicit build-SBOM limitation. Platform prerequisites retain their own terms.
