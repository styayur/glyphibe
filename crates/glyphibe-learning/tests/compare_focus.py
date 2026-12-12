"""Collect interleaved, fresh-process release-kernel timings and Windows peak RSS."""
# SPDX-License-Identifier: MPL-2.0
import argparse
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time


class Counters(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
        (name, ctypes.c_size_t) for name in (
            "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
            "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage",
            "PagefileUsage", "PeakPagefileUsage",
        )
    ]


def run(executable, lines):
    env = dict(os.environ, GLYPHIBE_BENCH_LINES=str(lines))
    with subprocess.Popen([executable, "--ignored", "--exact", "cold_scope_sample", "--nocapture"],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env) as process:
        peak = None
        if os.name == "nt":
            # Keep the process handle alive while querying its kernel-maintained
            # high-water mark. Sampling only WorkingSetSize would miss spikes.
            counters = Counters()
            counters.cb = ctypes.sizeof(counters)
            get_memory = ctypes.windll.psapi.GetProcessMemoryInfo
            get_memory.argtypes = (wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD)
            deadline = time.monotonic() + 120
            while True:
                if get_memory(int(process._handle), ctypes.byref(counters), counters.cb):
                    peak = max(peak or 0, counters.PeakWorkingSetSize)
                if process.poll() is not None:
                    break
                if time.monotonic() >= deadline:
                    process.kill()
                    raise TimeoutError("kernel observation exceeded 120 seconds")
                time.sleep(0.002)
        out, _ = process.communicate(timeout=120)
        if process.returncode:
            raise RuntimeError(out.decode(errors="replace"))
        value = re.search(rb"cold_scope_ms=([\d.]+)", out)
        if not value:
            raise ValueError("benchmark reported no observation")
        return {"ms": float(value[1]), "peak_working_set_bytes": peak}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("focus", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    versions = [("1.3.2", args.baseline.resolve()), ("1.3.3", args.focus.resolve())]
    rows = []
    for pair in range(30):
        for lines in (100, 1000, 5000, 20000):
            for version, executable in (versions if pair % 2 == 0 else versions[::-1]):
                rows.append({"pair": pair + 1, "version": version, "lines": lines,
                             **run(executable, lines)})
        print(f"completed pair {pair + 1}/30", file=sys.stderr, flush=True)
    harness = Path(__file__).with_name("focus_comparison.rs")
    args.output.write_text(json.dumps({
        "schema": 1, "harness_sha256": hashlib.sha256(harness.read_bytes()).hexdigest(),
        "os": sys.platform, "samples": rows,
    }, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
