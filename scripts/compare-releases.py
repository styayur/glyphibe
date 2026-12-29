# SPDX-License-Identifier: MPL-2.0
"""Interleave two already authenticated CLI binaries using isolated copies of public fixtures."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import shutil
import sqlite3
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--rounds", type=int, default=5)
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("positive round count required")
    work = args.directory.resolve()
    work.mkdir(parents=True, exist_ok=False)
    binaries = [args.baseline.resolve(strict=True), args.candidate.resolve(strict=True)]
    report = {"platform": platform.platform(), "binaries": [
        {"version": subprocess.check_output([exe, "--version"], text=True).strip(),
         "sha256": hashlib.sha256(exe.read_bytes()).hexdigest()} for exe in binaries],
        "samples": [], "integrity": []}

    def save():
        (work / "observations.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")

    def run(which, phase, *command):
        name = f"{len(report['samples']):03}-{phase}"
        start = time.perf_counter_ns()
        result = subprocess.run([binaries[which], "--repo", fixture, "--index", index, *command],
                                capture_output=True, check=False, timeout=180)
        record = {"name": name, "binary": which, "phase": phase, "code": result.returncode,
                  "ms": (time.perf_counter_ns() - start) / 1e6}
        report["samples"].append(record)
        for stream in ("stdout", "stderr"):
            (work / f"{name}.{stream}").write_bytes(getattr(result, stream))
        save()
        result.check_returncode()
        if command[0] == "analyze":
            data = json.loads(result.stdout)
            record.update({k: data[k] for k in ("nodes", "edges", "stats")})
            save()
        return result.stdout

    def integrity():
        with sqlite3.connect(index.as_uri() + "?mode=ro", uri=True) as db:
            rows = list(db.execute("PRAGMA integrity_check"))
            report["integrity"].append(rows)
            save()
            if rows != [("ok",)]:
                raise ValueError("SQLite integrity check failed")

    fixture = work / "upgrade"
    shutil.copytree(ROOT / "tests/fixtures/python", fixture)
    index = work / "upgrade.sqlite"
    run(0, "legacy", "analyze")
    integrity()
    original = json.loads(run(0, "legacy-search", "search", "calculate"))
    if not original or original != json.loads(run(1, "read-legacy", "search", "calculate")):
        raise ValueError("Legacy query differed")
    run(1, "upgrade", "analyze")
    integrity()
    run(1, "before", "export", "--output", work / "before.json")
    upgraded = json.loads(run(1, "current-search", "search", "calculate"))
    # First analysis records added entities. A subsequent scan must classify those exact
    # symbols as unchanged. Compare both readers on the same snapshot, including status.
    expected = [dict(row, change="unchanged") for row in original]
    if any(row["change"] != "added" for row in original) or upgraded != expected:
        raise ValueError("Unexpected identity, evidence, or change status after reindex")
    if upgraded != json.loads(run(0, "reverse-read", "search", "calculate")):
        raise ValueError("Old reader no longer sees the same symbols")
    with (fixture / "main.py").open("a", encoding="utf8") as source:
        source.write("\ndef additional_call():\n    return calculate(5)\n")
    run(1, "delta", "analyze")
    run(1, "after", "export", "--output", work / "after.json")
    integrity()
    for turn in range(args.rounds):
        for which in ([0, 1] if turn % 2 == 0 else [1, 0]):
            fixture = work / f"public-{turn}-{which}"
            shutil.copytree(ROOT / "tests/fixtures", fixture)
            index = work / f"{turn}-{which}.sqlite"
            run(which, "cold-index", "analyze")
            run(which, "warm-index", "analyze")
            run(which, "search", "search", "floor")
            with (fixture / "python/main.py").open("a", encoding="utf8") as source:
                source.write("\ndef new_entry():\n    return calculate(1)\n")
            run(which, "single-edit", "analyze")
    print(json.dumps({"samples": len(report["samples"]), "integrity": report["integrity"]}))


if __name__ == "__main__":
    main()
