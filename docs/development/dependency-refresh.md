# Refreshing dependency evidence

Dependency PRs change the inputs bound into the committed license inventory.
From the repository root, install the locked desktop dependencies with npm
lifecycle scripts enabled. The [postinstall step](../../apps/desktop/security/README.md)
applies the local picomatch fix. Verify the Rust backports before collecting notices.

```sh
npm ci --prefix apps/desktop
python scripts/verify-source-backports.py
python scripts/audit-dependencies.py --fetch-missing-license-texts
python scripts/audit-dependencies.py --check
cargo install cargo-audit --version 0.22.2 --locked
python scripts/refresh-security-audits.py
python scripts/audit-native-notices.py
python -m unittest discover -s tests -p 'test_*.py'
```

Review and commit the regenerated inventory, SPDX document, notices and any new
original license texts with the manifest/lock changes. Do not edit input hashes
to make an old inventory appear current. Network notice recovery verifies npm
tarball integrity and retains exact notice bytes without executing package code.
The audit refresh collects every target ledger even if one audit fails, records
the actual exit codes and input hashes, and exits unsuccessfully for any failure
or unavailable result. A refreshed ledger is not a clean-security claim.

For an environment without all source packages, manually dispatch CI on the
dependency branch with `refresh_inventory=true`. Its `Generate dependency inventory candidate` job produces
the `dependency-inventory-candidate` artifact. Review the generated files before committing them. It never writes to the
repository. The normal dependency audit still checks the committed inventory;
the candidate job cannot make a stale PR pass that check. All security audit,
platform build and test checks remain required as configured by the repository.
