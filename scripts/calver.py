# SPDX-License-Identifier: MPL-2.0
"""Product version mapping. Protocol and storage revisions have independent lifetimes."""

import re
from datetime import datetime, timezone

VERSION = re.compile(
    r"([2-9][0-9]{3})\.([1-9]|1[0-2])\.(0|[1-9][0-9]{0,4})"
    r"(?:-(alpha|beta|rc)\.([1-9][0-9]{0,3}))?"
)


def chrome_version(product: str) -> str:
    match = VERSION.fullmatch(product)
    if not match or int(match[3]) > 65535:
        raise ValueError(f"Invalid Glyphibe CalVer {product!r}")
    year, month, patch, stage, serial = match.groups()
    rank = 65535 if not stage else {"alpha": 0, "beta": 10000, "rc": 20000}[stage] + int(serial)
    return f"{year}.{month}.{patch}.{rank}"


def check_release(product: str, now=None) -> None:
    chrome_version(product)
    now = now or datetime.now(timezone.utc)
    if "-" in product or not product.startswith(f"{now.year}.{now.month}."):
        raise ValueError("Stable requires the current UTC year and month and no prerelease suffix")
