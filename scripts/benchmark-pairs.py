# SPDX-License-Identifier: MPL-2.0
"""Alternate two verified CLIs on identical large-project edits, keeping every timing."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import platform
import sqlite3
import subprocess
import tempfile
import time

from benchmark import cli, workload


def summary(values):
    ordered = sorted(values)
    return {label: ordered[math.ceil(p * len(ordered)) - 1]
            for label, p in (("p50", .5), ("p95", .95), ("max", 1))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--functions", type=int, default=10000)
    args = parser.parse_args()
    if args.rounds < 1 or not 100 <= args.functions <= 10000:
        parser.error("use positive rounds and 100–10000 functions")
    work = args.directory.resolve()
    work.mkdir(parents=True, exist_ok=False)
    binaries = [args.baseline.resolve(strict=True), args.candidate.resolve(strict=True)]
    report = {"platform": platform.platform(), "processor": platform.processor(),
              "functions": args.functions, "rounds": args.rounds, "os_cache": "uncontrolled",
              "start_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
              "binaries": [{"sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
                            "version": subprocess.check_output([exe, "--version"], text=True).strip()}
                           for exe in binaries], "samples": [], "complete": False}
    path = work / "pairs.json"

    def save():
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
        temp.replace(path)

    def measure(phase, *command):
        record = {"pair": turn, "binary": which, "phase": phase, "started": time.time()}
        report["samples"].append(record)
        save()
        try:
            metrics, data = cli(binaries[which], source, index, *command)
            record.update(metrics)
            if phase in ("cold", "warm", "edit"):
                record.update({key: data[key] for key in ("nodes", "edges", "stats")})
            return data
        except Exception as exc:
            record["error"] = type(exc).__name__
            raise
        finally:
            save()

    for turn in range(args.rounds):
        # Identical canonical root for both readers, fresh databases per pair.
        with tempfile.TemporaryDirectory(dir=work) as scratch:
            source = Path(scratch) / "source"
            report["source_bytes"] = workload(source, args.functions)
            target = source / "shard_0000.py"
            original = target.read_bytes()
            changed = original.replace(b"return value", b"return value + 0", 1)
            reference = None
            for which in ([1, 0] if turn % 2 else [0, 1]):
                target.write_bytes(original)
                index = Path(scratch) / f"index-{which}.sqlite"
                cold = measure("cold", "analyze")
                for _ in range(5):
                    warm = measure("warm", "analyze")
                    if cold["nodes"] != warm["nodes"] or warm["stats"]["parsed_files"]:
                        raise RuntimeError("warm graph changed or reparsed")
                target.write_bytes(changed)
                edit = measure("edit", "analyze")
                if edit["stats"]["parsed_files"] != 1:
                    raise RuntimeError("expected one reparsed file")
                page = measure("graph", "graph", "--plane", "architecture", "--level", "5", "--limit", "100000")
                nodes = {n["id"] for n in page["nodes"] if n["kind"] == "function" and n["change"] != "removed"}
                edges = {(e["source"], e["target"], e["id"]) for e in page["edges"] if e["relation"] == "calls"
                         and not e["stale"] and e["source"] in nodes and e["target"] in nodes}
                if len(nodes) != args.functions or len(edges) != args.functions - 1:
                    raise RuntimeError("generated call graph incomplete")
                results = [measure("search", "search", "f_", "--limit", "10") for _ in range(5)]
                current = (nodes, edges, results, edit["nodes"], edit["edges"])
                if reference is not None and current != reference:
                    raise RuntimeError("paired identities, graph counts or searches differ")
                reference = current
                with sqlite3.connect(index.as_uri() + "?mode=ro", uri=True) as db:
                    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                        raise RuntimeError("index integrity failed")
                db.close()
                report["samples"][-1].update(integrity="ok", functions=len(nodes), calls=len(edges))
                save()
    report["ms"] = {phase: [summary([row["elapsed_ms"] for row in report["samples"]
                                    if row["phase"] == phase and row["binary"] == which])
                             for which in (0, 1)] for phase in ("cold", "warm", "edit", "search", "graph")}
    report["complete"] = True
    save()
    print(json.dumps(report["ms"]))


if __name__ == "__main__":
    main()
