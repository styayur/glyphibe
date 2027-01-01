# Releasing a reviewed version

The [gate ledger](release-gates.md) and supporting evidence control approval.
A successful build or CI run alone cannot approve a Stable release. Maintainers
must inspect the full native lifecycle, security, provenance and performance
results. Never replace historical releases or force-push Git history.

Use the [CalVer guide](calver.md) to check source identities. Record the
workflow run, attempt, artifact ID, archive digest and source commit.
Keep the hosted build receipt separately. Never publish a PR merge-ref build.

A push or PR can still run the [Windows CI job](../../.github/workflows/ci.yml)
after the release month has passed. For an older stable version, the job first
checks that the matching GitHub release was published as stable. It then builds
and packages the binaries for testing and records a receipt without uploading
Windows release assets. A maintenance run cannot supply a new release.
A manual CI build of Stable still checks the UTC month.

- For an RC, add `-Candidate` to both PowerShell commands below.
- For Stable, omit `-Candidate` from both commands. Run
  `python scripts/check-version.py --stable` immediately before creating
  the release. If the UTC month has changed, rebuild, review and reverify.
- For either build, extract the same run's `tested-extension` artifact.
  Use the directory containing `dist/` and `artifacts/` as `TESTED_EXTENSION`.
  Packaging always requires `-ExtensionDirectory`.

1. Review the implementation and claims on a feature PR. Complete Rust
   format/Clippy/tests, frontend typecheck/lint/unit/E2E, CLI/SDK/Agent checks,
   boundary review, license inventory, target audits and reproducible benchmarks.
2. Build the CLI and NSIS desktop installer from committed reviewed source using
   `scripts/build-windows-release.ps1 -TargetDirectory TARGET`. The script remaps
   workspace, user and target paths in Rust diagnostics, scans both executables
   for the original private prefixes, verifies actual native packaging tools and
   writes hash-bound `glyphibe-build-provenance.json` outside the source tree.
   Use an external Cargo target where local disk capacity requires it. The
   Windows CI job uploads full assets only for stable and candidate builds.
   Record its actual hosted image, compiler and Visual Studio product metadata.
   Set `CARGO_HOME` to an isolated generic build-cache directory outside the user,
   workspace and target prefixes: native C compiler diagnostics are not covered
   by Rust's remapping. CI uses the hosted runner's generic temporary directory.
   The script rejects a source-cache location that could retain a private prefix.
3. Install the NSIS package and verify the upgrade path. Open the public fixture, test
   initial camera framing, sphere selection/orbit, all four modes, source,
   teaching, synchronized controls, window close/reopen, uninstall and reinstall.
   Record executable/installer hashes, actual outcomes and genuine screenshots.
   Check bundled original legal-file hashes. Do not modify analyzed projects.
   `scripts/verify-installed.py --assets ASSETS --installed INSTALL_ROOT --version REVIEWED_VERSION --output EXTERNAL_REPORT` checks installed payload/notice bytes, including Tauri's documented NSIS marker patch; it does not replace actual GUI interaction.
4. Finish the documentation and evidence, pass all required checks and merge
   through the protected branch. Verify main is synchronized and clean, and
   its final CI results pass. Source versions must agree before packaging.
5. Run the packaging command below with the reviewed Cargo target,
   a new empty external output directory and the tested extension.
   The script reads the product version from the workspace by default.

   ```powershell
   .\scripts\package-release.ps1 -TargetDirectory TARGET -OutputDirectory OUTPUT -ExtensionDirectory TESTED_EXTENSION
   ```

   The script refuses uncommitted source, records the source SHA and hashes,
   includes original notices in every ZIP, and produces `SHA256SUMS`.
   It requires matching source/binary provenance and includes the sanitized
   `build-provenance.json`. Download the CI candidate artifact for native
   validation when the hosted runner is the distribution build environment.
   Upload only top-level files; `stage-*` directories are local packaging inputs.
6. Create an annotated source tag and a **draft** release with the real assets.
   This is publication preparation, not Stable approval. Re-download every asset
   to another empty directory. Do not verify cached upload inputs as downloads.
7. Compute the SHA-256 of the **local packaging** `SHA256SUMS` and CLI executable
   as independent trust anchors. Run the following verification against the
   downloaded directory and the matching source checkout:

```text
python scripts/verify_release_assets.py --directory DOWNLOADED --version REVIEWED_VERSION --extension-dist TESTED_EXTENSION/dist --source-commit REVIEWED_SHA --trusted-sums-sha256 LOCAL_SUMS_SHA --run-cli --trusted-cli-sha256 LOCAL_CLI_SHA --output EXTERNAL_REPORT_JSON
```

The script verifies full top-level coverage, every hash/size, source identity,
exact ZIP member sets, legal-file and executable payload hashes, traversal and
symlink rejection. The hash-pinned Windows execution then checks version/help,
doctor JSON and a real offline fixture analysis/search with no API keys and
unreachable HTTP proxies. It never extracts archives or executes analyzed code.
The verification report stays outside the downloaded directory so it cannot
silently change checksum coverage.

8. Compare the downloaded installer hash with the installer actually used for
   lifecycle validation. Record the remote verification outcome and source SHA
   in release notes. Only after every necessary gate passes, publish as Latest,
   with both Draft and Prerelease false. Check the remote release flags and
   public assets again.

Windows artifacts are unsigned unless a securely managed certificate was
explicitly configured and the actual signatures verified. Do not promise that
SmartScreen warnings will be absent. The current CLI requires Microsoft's
Visual C++ v14 x64 Runtime; the desktop requires WebView2. Runtime prerequisites
and verified platforms belong in the installation and release notes.

Checksums detect distribution changes relative to the trusted packaging inputs;
they are not code signatures or proof that a binary was reproducibly built.

## Static downloads and production verification

The checked-in bilingual templates still point to v1.4.1. The
[staging script](../../scripts/check-site.mjs) replaces that version with
the workspace version and names the release Renaissance. Check the milestone
and approved links before staging a subsequent release.
Run `node scripts/check-site.mjs PREVIEW_IMAGES VERIFIED_ASSETS NEW_SITE` from
the reviewed stable source. Use the verified top-level download directory
and a fresh output path. This stages the current version, tag, documentation,
roadmap and nine download links. CI uses `-` for optional images and local
downloads during its pre-build layout check. A local layout check alone does
not verify the public site.

After the main build, Draft re-download and publication checks, confirm the
release is Latest and the annotated tag resolves to the reviewed main commit.
Publish only the staged HTML files and stylesheet to the public project site.
Keep the previous deployment available for rollback. Fetch both pages without
credentials, follow both language links and test the mobile layout. Compare the
downloaded bytes against the original trusted receipt and repeat the installed,
portable, CLI and unpacked-extension checks before closing the release.
