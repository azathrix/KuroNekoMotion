#!/usr/bin/env python3
"""Build the GitHub review source archive without local handoff files.

Run from any directory: python3 scripts/package-source.py
The ZIP uses sorted paths, fixed timestamps/permissions and DEFLATE level 9.
Identical inputs on the same Python/zlib toolchain produce identical bytes.
No build or dependency install is needed to assemble the source ZIP.
"""

import argparse
import hashlib
import os
from pathlib import Path
import sys
import zipfile


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "release/KomaHane-Preview-Source.zip"
MAX_FILE_BYTES = 26_214_400  # Hosting requires strictly less than 25 MiB.
PREFIX = "KomaHane/"
FIXED_TIME = (1980, 1, 1, 0, 0, 0)
SOURCE_DIRS = (".github", "desktop", "dist", "runtime", "tests", "scripts", "docs")
ROOT_FILES = (
    ".gitignore", "README.md", "CONTRIBUTING.md", "LICENSE", "LICENSE.md", "NOTICE", "package.json",
    "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock",
    "dev-server.mjs",
)
CURRENT_EXAMPLES = ("examples/browser-preset-v13", "examples/game-consumer-v15")
CACHE_DIRS = {
    ".git", "node_modules", ".godot", ".cache", "__pycache__",
    ".pytest_cache", ".mypy_cache", ".ruff_cache", "coverage",
    "playwright-report", "test-results",
}
CACHE_FILES = {".DS_Store", "Thumbs.db", ".coverage", "LOCAL_HANDOFF.md", "ROADMAP_LOCAL_CODEX.md", ".npmrc"}
CACHE_SUFFIXES = {".pyc", ".pyo", ".log", ".tmp", ".p12", ".pfx", ".key", ".pem"}
PACKAGE_NOTE = """KomaHane preview source for review

Includes the web editor, desktop host, both Godot runtime copies, GitHub
templates, tests, development scripts and documentation. See docs/LICENSING.md.
Browser fixture: examples/browser-preset-v13/.
Current Godot game consumer: examples/game-consumer-v15/.

Excluded from this download only:
- Git/dependency/editor caches and generated temporary files.
- dist/downloads/ (the source ZIP itself and separately published export ZIPs).
- Large browser download originals and numeric probe outputs, including
  browser-manual-v15/ and easing-v15/; their reports are included under docs/.
- Historical examples/ exports, recordings and extracted runtime duplicates.
- Provider deployment metadata outside the project source directories.

Historical evidence remains in the repository. Current assets are available
under dist/assets/; the validation scripts can generate new exports locally.
Rebuild: npm run package:source, or python3 scripts/package-source.py.
The original static host's 25 MiB limit applies only to files in dist/.
"""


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
    files = source_files(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(output.name + ".tmp")
    try:
        with zipfile.ZipFile(temporary, "w") as archive:
            for path in files:
                write_entry(archive, path.relative_to(ROOT).as_posix(), path.read_bytes())
            write_entry(archive, "SOURCE_PACKAGE.txt", PACKAGE_NOTE.encode("utf-8"))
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
    print(f"Entries: {len(files) + 1}; size: {size:,} bytes ({size / 1_048_576:.2f} MiB)")
    if output.is_relative_to(ROOT / "dist"):
        print(f"Headroom: {MAX_FILE_BYTES - size:,} bytes below the strict file limit")
    print(f"SHA-256: {hashlib.sha256(output.read_bytes()).hexdigest()}")
    print("Included: GitHub templates and workflows, desktop, dist (except downloads), runtime, tests, scripts, docs, root project files, examples/browser-preset-v13, examples/game-consumer-v15")
    print("Excluded: historical examples, dist/downloads, dependency/Git/cache directories, logs and temporary files")
    oversized = sorted((p.stat().st_size, p.relative_to(ROOT).as_posix())
                       for p in (ROOT / "dist").rglob("*")
                       if p.is_file() and p.stat().st_size >= MAX_FILE_BYTES)
    if oversized:
        raise ValueError("Other distribution files exceed the hosting limit: " + "; ".join(f"{name} ({count:,} bytes)" for count, name in oversized))
    print("Distribution scan: every file in dist/ is below 26,214,400 bytes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Destination ZIP (default: release/KomaHane-Preview-Source.zip)")
    args = parser.parse_args()
    try:
        build(args.output.resolve())
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        print(f"Packaging failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
