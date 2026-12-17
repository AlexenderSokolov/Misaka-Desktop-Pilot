"""Build independent clean working trees from public Git sources only."""
from __future__ import annotations

import os
from pathlib import Path
import struct
import subprocess
import zlib

SOURCE = Path(__file__).resolve().parent
UPSTREAM = "https://github.com/Luciole-Studio/Misaka-Agent.git"
REVISION = "59e4aad78c91f02d74f78c7b152ff35b92f8cd1c"
BASE_TREE = "94256d668fb1d6732c855201112240d7110d8132"


def git(directory, *args, data=None):
    return subprocess.check_output(["git", "-C", directory, *args], input=data)


def value(directory, *args):
    return git(directory, *args).decode("utf8").strip()


def png(size):
    """Rasterize the geometry of gui/apps/web/public/brand.svg for Electron and NSIS."""
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))

    def pixel(x, y):
        dx, dy = abs(x - 240), abs(y - 240)
        if max(dx - 132, 0) ** 2 + max(dy - 132, 0) ** 2 > 108 ** 2:
            return 0, 0, 0, 0
        if (dx ** 2 + (y - 244.13) ** 2 <= 115.98 ** 2
                and dx ** 2 + (y - 157.12) ** 2 > 29.10 ** 2
                and dx ** 2 + (y - 293.44) ** 2 > 72.62 ** 2):
            return 255, 255, 255, 255
        return 203, 56, 98, 255

    scale = 480 / size
    rows = bytearray()
    for row in range(size):
        rows.append(0)
        for col in range(size):
            samples = [pixel((col + x) * scale, (row + y) * scale)
                       for x in (.25, .75) for y in (.25, .75)]
            channels = [sum(values) for values in zip(*samples)]
            count = channels[3] // 255
            rows.extend(v // max(1, count) for v in channels[:3])
            rows.append(channels[3] // 4)
    header = struct.pack(">2I5B", size, size, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def icons(build):
    (build / "brand-icon.png").write_bytes(png(512))
    sizes = (16, 32, 48, 64, 128, 256)
    directory = bytearray(struct.pack("<3H", 0, 1, len(sizes)))
    images = bytearray()
    for size in sizes:
        image = png(size)
        directory.extend(struct.pack("<4B2H2I", size % 256, size % 256, 0, 0, 1,
                                     32, len(image), 6 + 16 * len(sizes) + len(images)))
        images.extend(image)
    (build / "misaka.ico").write_bytes(directory + images)


def materialize(name, upstream):
    target = Path.cwd() / name
    if target.exists():
        raise SystemExit(f"Choose a clean workspace, already exists: {target}")
    target.mkdir()
    git(target, "init", "--quiet")
    git(target, "config", "core.autocrlf", "false")
    if name == "agent":
        if upstream.exists():
            if value(upstream, "rev-parse", "HEAD") != REVISION:
                raise SystemExit("Unexpected upstream checkout")
            if value(upstream, "rev-parse", "HEAD^{tree}") != BASE_TREE:
                raise SystemExit("Unexpected upstream source tree")
            pack = git(upstream, "pack-objects", "--stdout", "--revs", data=(BASE_TREE + "\n").encode())
            git(target, "index-pack", "--stdin", data=pack)
            git(target, "read-tree", BASE_TREE)
        else:
            git(target, "fetch", "--quiet", "--no-tags", "--depth=1", UPSTREAM, REVISION)
            if value(target, "rev-parse", "FETCH_HEAD^{tree}") != BASE_TREE:
                raise SystemExit("Unexpected upstream source tree")
            git(target, "read-tree", BASE_TREE)
    # Import only the selected subtree from the committed integration revision.
    rows = git(SOURCE, "ls-tree", "-rz", "HEAD:" + name).rstrip(b"\0").split(b"\0")
    import json
    locked = json.loads(git(SOURCE, "show", "HEAD:source-lock.json"))
    if locked[name] != value(SOURCE, "rev-parse", "HEAD:" + name):
        raise SystemExit("Source tree changed: " + name)
    entries = []
    for row in rows:
        header, path = row.split(b"\t", 1)
        mode, kind, digest = header.split()
        if kind != b"blob" or mode not in (b"100644", b"100755"):
            raise SystemExit("Unexpected file type")
        entries.append((mode, digest, path))
    pack = git(SOURCE, "pack-objects", "--stdout", data=b"".join(d + b"\n" for _, d, _ in entries))
    git(target, "index-pack", "--stdin", data=pack)
    git(target, "update-index", "-z", "--index-info", data=b"".join(
        m + b" " + d + b"\t" + path + b"\0" for m, d, path in entries))
    git(target, "checkout-index", "-f", "-a")
    if name == "gui":
        icons(target / "apps/desktop/build")
        git(target, "add", "-f", "--", "apps/desktop/build/brand-icon.png", "apps/desktop/build/misaka.ico")
    tree = value(target, "write-tree")
    head = value(target, "commit-tree", tree, "-m", "Misaka desktop verification " + name)
    git(target, "checkout", "--quiet", "--detach", head)
    if value(target, "status", "--porcelain"):
        raise SystemExit("Uncommitted changes in " + name)
    print(name, tree, head, flush=True)


if __name__ == "__main__":
    for role in ("AUTHOR", "COMMITTER"):
        os.environ[f"GIT_{role}_NAME"] = "Misaka Pilot"
        os.environ[f"GIT_{role}_EMAIL"] = "pilot@localhost.invalid"
        os.environ[f"GIT_{role}_DATE"] = "2026-12-13T00:00:00+00:00"
    for project in ("agent", "gui"):
        materialize(project, Path.cwd() / "upstream")
