# SPDX-License-Identifier: MPL-2.0
"""Bind the extension ZIP to the directory exercised by browser CI."""
from pathlib import Path
import sys

from verify_release_assets import verify_extension

directory = Path(sys.argv[1])
print(verify_extension(directory / "artifacts", sys.argv[2], Path(__file__).resolve().parents[1], directory / "dist"))
