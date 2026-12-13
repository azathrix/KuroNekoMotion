#!/usr/bin/env python3
"""Build the GitHub review source archive without local handoff files.

Run from any directory: python3 scripts/package-source.py
The ZIP uses sorted paths, fixed timestamps/permissions and DEFLATE level 9.
Identical inputs on the same Python/zlib toolchain produce identical bytes.
No build or dependency install is needed to assemble the source ZIP.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
DEFAULT_OUTPUT = ROOT / f"release/KuroNekoMotion-{VERSION}-Preview-Source.zip"
MAX_FILE_BYTES = 26_214_400  # Hosting requires strictly less than 25 MiB.
PREFIX = "KuroNekoMotion/"
FIXED_TIME = (1980, 1, 1, 0, 0, 0)
SOURCE_DIRS = (".github", "desktop", "dist", "runtime", "tests", "scripts", "docs", "art/moonbell", "art/windbell")
ROOT_FILES = (
    ".gitignore", "README.md", "CHANGELOG.md", "CONTRIBUTING.md", "LICENSE", "LICENSE.md", "NOTICE", "package.json",
    "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock",
    "dev-server.mjs", "SOURCE_PACKAGE.txt", ".gitattributes",
)
CURRENT_EXAMPLES = ("examples/browser-preset-v13", "examples/game-consumer-v15", "examples/moonbell", "examples/windbell")
CACHE_DIRS = {
    ".git", "node_modules", ".godot", ".cache", "__pycache__",
    ".pytest_cache", ".mypy_cache", ".ruff_cache", "coverage",
    "playwright-report", "test-results",
}
CACHE_FILES = {".DS_Store", "Thumbs.db", ".coverage", "LOCAL_HANDOFF.md", "ROADMAP_LOCAL_CODEX.md", ".npmrc"}
CACHE_SUFFIXES = {".pyc", ".pyo", ".log", ".tmp", ".p12", ".pfx", ".key", ".pem"}


def excluded(path, output):
    relative = path.relative_to(ROOT)
    return (
        any(part in CACHE_DIRS for part in relative.parts)
        or relative.parts[:2] == ("dist", "downloads")
        or path.name in CACHE_FILES or path.name.startswith(".env")
        or (path.name.lower().endswith((".atelier-project.json", ".atelier.json"))
            and relative.as_posix() != "examples/browser-preset-v13/atelier-preset-v13.atelier.json")
        or path.suffix.lower() in CACHE_SUFFIXES
        or path.resolve() == output
    )


def source_files(output):
    for name in ("LICENSE", "SOURCE_PACKAGE.txt"):
        if not (ROOT / name).is_file():
            raise ValueError(f"Required source file is missing: {name}")
    files = {ROOT / name for name in ROOT_FILES if (ROOT / name).is_file()}
    for name in (*SOURCE_DIRS, *CURRENT_EXAMPLES):
        folder = ROOT / name
        if not folder.is_dir():
            raise ValueError(f"Required source directory is missing: {name}")
        for current, directories, names in os.walk(folder, followlinks=False):
            current = Path(current)
            directories[:] = sorted(d for d in directories if not excluded(current / d, output))
            for directory in directories:
                if (current / directory).is_symlink():
                    raise ValueError(f"Source symlinks must be resolved explicitly: {current / directory}")
            for name in names:
                path = current / name
                if excluded(path, output):
                    continue
                if path.is_symlink():
                    raise ValueError(f"Source symlinks must be resolved explicitly: {path}")
                files.add(path)
    return sorted(files, key=lambda path: path.relative_to(ROOT).as_posix())


def write_entry(archive, name, data):
    info = zipfile.ZipInfo(PREFIX + name, date_time=FIXED_TIME)
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)


def build(output):
    if output.name != DEFAULT_OUTPUT.name:
        raise ValueError(f"Expected versioned source filename {DEFAULT_OUTPUT.name}")
    subprocess.run(["node", "scripts/version.mjs"], cwd=ROOT, check=True)
    files = source_files(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(output.name + ".tmp")
    try:
        with zipfile.ZipFile(temporary, "w") as archive:
            for path in files:
                write_entry(archive, path.relative_to(ROOT).as_posix(), path.read_bytes())
        size = temporary.stat().st_size
        if output.is_relative_to(ROOT / "dist") and size >= MAX_FILE_BYTES:
            raise ValueError(f"Source ZIP is {size:,} bytes; it must be below {MAX_FILE_BYTES:,} bytes. The previous download was not replaced.")
        with zipfile.ZipFile(temporary) as archive:
            damaged = archive.testzip()
            if damaged:
                raise ValueError(f"ZIP CRC verification failed: {damaged}")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)

    print(f"Source ZIP: {output}")
    print(f"Entries: {len(files)}; size: {size:,} bytes ({size / 1_048_576:.2f} MiB)")
    if output.is_relative_to(ROOT / "dist"):
        print(f"Headroom: {MAX_FILE_BYTES - size:,} bytes below the strict file limit")
    print(f"SHA-256: {hashlib.sha256(output.read_bytes()).hexdigest()}")
    print("Included: root project files, " + ", ".join((*SOURCE_DIRS, *CURRENT_EXAMPLES)))
    print("Excluded: historical examples, dist/downloads, dependency/Git/cache directories, logs and temporary files")
    oversized = sorted((p.stat().st_size, p.relative_to(ROOT).as_posix())
                       for p in (ROOT / "dist").rglob("*")
                       if p.is_file() and p.stat().st_size >= MAX_FILE_BYTES)
    if oversized:
        raise ValueError("Other distribution files exceed the hosting limit: " + "; ".join(f"{name} ({count:,} bytes)" for count, name in oversized))
    print("Distribution scan: every file in dist/ is below 26,214,400 bytes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help=f"Destination ZIP (default: {DEFAULT_OUTPUT.relative_to(ROOT).as_posix()})")
    args = parser.parse_args()
    try:
        build(args.output.resolve())
    except (OSError, ValueError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        print(f"Packaging failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
