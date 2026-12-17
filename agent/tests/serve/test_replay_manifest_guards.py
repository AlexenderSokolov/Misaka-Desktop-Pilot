"""Replay entry points must import and skip without private evidence."""

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_replay_modules_skip_without_private_inputs():
    env = os.environ.copy()
    for name in (
        "MISAKA_PILOT_ONLINE",
        "MISAKA_PILOT_TRIALS",
        "MISAKA_PILOT_REPLAY_MANIFEST",
    ):
        env.pop(name, None)
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-q",
            "-ra",
            "--tb=short",
            "tests/test_pilot_delivery_replay.py",
            "tests/test_native_research_delivery_replay.py",
        ],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        timeout=120,
    )
    output = result.stdout + result.stderr
    assert result.returncode == 0, output
    skipped = sum(int(count) for count in re.findall(r"^SKIPPED \[(\d+)\] ", output, flags=re.MULTILINE))
    assert skipped == 6, output
