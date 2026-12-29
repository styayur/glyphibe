# SPDX-License-Identifier: MPL-2.0
from datetime import date
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from calver import check_release, chrome_version


class CalendarVersion(unittest.TestCase):
    def test_upgrades(self):
        versions = ["1.4.1.0"] + [chrome_version("2026.12.0" + suffix) for suffix in
                                 ("-alpha.1", "-alpha.9999", "-beta.1", "-beta.9999", "-rc.1", "-rc.9999", "")]
        versions.extend(map(chrome_version, ("2026.12.1-alpha.1", "2027.1.0")))
        components = [tuple(map(int, v.split("."))) for v in versions]
        self.assertEqual(components, sorted(set(components)))
        self.assertTrue(all(len(c) == 4 and max(c) <= 65535 for c in components))

    def test_invalid(self):
        for version in ("2026.0.1", "2026.13.1", "2026.01.0", "2026.1.00", "2026.1.65536",
                        "2026.1.0-rc.0", "2026.1.0-beta.10000", "2026.1.0+meta", "1.4.1"):
            with self.subTest(version=version), self.assertRaises(ValueError):
                chrome_version(version)

    def test_stable(self):
        now = date(2027, 1, 1)
        check_release("2027.1.0", now)
        for version in ("2026.12.0", "2027.1.0-rc.1"):
            with self.assertRaises(ValueError):
                check_release(version, now)
