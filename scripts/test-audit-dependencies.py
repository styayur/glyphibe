#!/usr/bin/env python3
# SPDX-License-Identifier: MPL-2.0
"""Focused security and policy regression tests for notice collection."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("audit", Path(__file__).with_name("audit-dependencies.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class AuditTests(unittest.TestCase):
    def test_vendored_dependencies_stay_in_license_inventory(self):
        root = Path(__file__).resolve().parents[1]
        packages = []
        for name, version, license_id in [("rmcp", "3.9.0", "Apache-2.0"), ("glib", "0.18.5", "MIT")]:
            packages.append({"id": name, "name": name, "version": version, "license": license_id,
                "source": None, "manifest_path": str(root / "vendor" / name / "Cargo.toml"),
                "repository": "https://example.invalid/upstream", "license_file": None})
        metadata = {"workspace_root": str(root), "workspace_members": [], "packages": packages,
                    "resolve": {"nodes": []}}
        with patch.object(audit, "cargo_metadata", return_value=metadata):
            inventory, _ = audit.cargo_inventory(root, True)
        for package in packages:
            record = inventory[f"cargo:{package['name']}@{package['version']}"]
            self.assertTrue(record["notices_raw"])
            self.assertIsNone(record["checksum"])
            self.assertIn("payload_inventory_sha256", record["source_backport"])

    def test_unreviewed_local_dependency_is_rejected(self):
        root = Path(__file__).resolve().parents[1]
        with self.assertRaises(ValueError):
            audit.backport_metadata(root, {"source": None, "id": "unknown", "name": "unknown",
                "manifest_path": str(root / "vendor/unknown/Cargo.toml")}, [])

    def test_vendored_source_tampering_and_missing_notices_fail(self):
        root = Path(__file__).resolve().parents[1]
        spec = importlib.util.spec_from_file_location("backport_verifier", root / "scripts/verify-source-backports.py")
        verifier = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(verifier)
        original_read = Path.read_bytes
        for target in ["src/clock.rs", "LICENSE"]:
            def altered(path):
                if path == root / "vendor/rmcp" / target:
                    return b"tampered payload"
                return original_read(path)
            with patch.object(Path, "read_bytes", altered):
                with self.assertRaises(ValueError):
                    verifier.verify(root, "rmcp")

    def test_unknown_restrictive_atoms_are_not_substring_approved(self):
        for expression in [None, "", "MIT-Noncommercial", "MIT AND LicenseRef-Secret", "PolyForm-Noncommercial-1.0.0", "AGPL-3.0-only", "MIT; RunSomething", "MIT OR", "(MIT", "MIT WITH Invented-exception"]:
            self.assertIsNone(audit.expression_choice(expression)[0], expression)

    def test_alternatives_conjunctions_and_legacy_cargo_are_explicit(self):
        self.assertEqual(audit.expression_choice("MIT OR GPL-3.0-only")[0], "MIT")
        self.assertEqual(audit.expression_choice("(Apache-2.0 OR MIT) AND Unicode-3.0")[0], "(Apache-2.0 AND Unicode-3.0)")
        self.assertEqual(audit.expression_choice("Apache-2.0 WITH LLVM-exception")[0], "Apache-2.0 WITH LLVM-exception")
        self.assertEqual(audit.expression_choice("MIT/Apache-2.0"), ("MIT", "legacy slash normalized to OR"))

    def test_source_collection_copies_notices_without_implementation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "LICENSE-MIT").write_text("Original license and copyright text")
            (root / "run.js").write_text("executeDangerousCode();")
            result = audit.notice_files(root)
            self.assertEqual(list(result), ["LICENSE-MIT"])
            self.assertNotIn(b"executeDangerousCode", b"".join(result.values()))

    def test_notice_recovery_rejects_unpinned_or_unapproved_hosts(self):
        with tempfile.TemporaryDirectory() as directory:
            for repo, revision in [("https://example.invalid/repo", "a" * 40), ("https://github.com/a/b", "main")]:
                with self.assertRaises(ValueError):
                    audit.github_notices(repo, revision, "", Path(directory))
            with self.assertRaises(ValueError):
                audit.archive_notices("http://registry.npmjs.org/a.tgz", "sha512-xxx", Path(directory))

    def test_source_hashes_ignore_git_line_endings_without_altering_notice_hashes(self):
        with tempfile.TemporaryDirectory() as directory:
            first, second = Path(directory) / "lf", Path(directory) / "crlf"
            first.write_bytes(b"name = 'example'\nversion = '1'\n")
            second.write_bytes(b"name = 'example'\r\nversion = '1'\r\n")
            self.assertEqual(audit.source_hash(first), audit.source_hash(second))



    def test_embedded_archive_notices_keep_original_license_text_only(self):
        import base64
        import hashlib
        import io
        import tarfile

        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            payload = io.BytesIO()
            with tarfile.open(fileobj=payload, mode="w:gz") as archive:
                files = {
                    "package/esrecurse.js": b"/*\nRedistribution and use in source and binary forms\nTHIS SOFTWARE IS PROVIDED\n*/\nexecuteDangerousCode();\n",
                    "package/README.md": b"# Package\n\n## License\n\nPermission is hereby granted\n\nTHE SOFTWARE IS PROVIDED\n",
                    "package/nested/run.js": b"executeDangerousCode();\n",
                    "package/../package/escape.js": b"executeDangerousCode();\n",
                }
                for name, data in files.items():
                    info = tarfile.TarInfo(name)
                    info.size = len(data)
                    archive.addfile(info, io.BytesIO(data))
            content = payload.getvalue()
            integrity = "sha512-" + base64.b64encode(hashlib.sha512(content).digest()).decode()
            url = "https://registry.npmjs.org/esrecurse/-/esrecurse-4.3.0.tgz"
            (cache / (hashlib.sha256(url.encode()).hexdigest() + ".tgz")).write_bytes(content)
            notices = audit.embedded_archive_notices(url, integrity, cache)
            blob = b"".join(notices.values())
            self.assertIn(b"Redistribution and use in source and binary forms", blob)
            self.assertIn(b"Permission is hereby granted", blob)
            self.assertNotIn(b"executeDangerousCode", blob)
            with self.assertRaises(ValueError):
                audit.embedded_archive_notices("http://registry.npmjs.org/a.tgz", integrity, cache)

if __name__ == "__main__":
    unittest.main()
