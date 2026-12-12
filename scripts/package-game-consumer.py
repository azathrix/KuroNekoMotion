#!/usr/bin/env python3
"""Package the self-contained Godot game consumer after its native validation.

Run from any directory: python3 scripts/package-game-consumer.py
Sorted members, fixed timestamps/permissions and DEFLATE level 9 make identical
inputs reproducible on the same Python/zlib toolchain. The previous ZIP is kept
if inputs are incomplete, change during packaging, or fail verification.
"""

import argparse
import base64
import binascii
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "examples/game-consumer-v15"
DEFAULT_OUTPUT = ROOT / "dist/downloads/godot-game-consumer-v15.zip"
PREFIX = "godot-game-consumer-v15/"
FIXED_TIME = (1980, 1, 1, 0, 0, 0)
MAX_FILE_BYTES = 26_214_400
REQUIRED = {
    "project.godot", "game_scene.tscn", "game_consumer.gd", "motion_player.gd",
    "character.motion.json", "projectile.motion.json", "impact.motion.json",
    "skin_placement.motion.json", "consumer_check.gd", "expected.json",
    "manifest.json", "report.json", "native-output.txt", "README.md",
}
CACHE_DIRS = {
    ".git", ".godot", ".cache", "__pycache__", "node_modules", ".pytest_cache",
    ".mypy_cache", ".ruff_cache", ".idea", ".vscode", "coverage", "test-results",
}
CACHE_FILES = {".DS_Store", "Thumbs.db", ".coverage"}
CACHE_SUFFIXES = {".pyc", ".pyo", ".tmp", ".bak", ".log"}
RESOURCE_PATH = re.compile(r"[\"']res://([^\"']+)[\"']")
INLINE_IMAGE = re.compile(r"^data:image/(png|jpe?g|webp);base64,(.+)$", re.IGNORECASE | re.DOTALL)


def excluded(path):
    return (
        any(part in CACHE_DIRS for part in path.relative_to(SOURCE).parts)
        or path.name in CACHE_FILES
        or path.suffix.lower() in CACHE_SUFFIXES
        or path.name.endswith("~")
    )


def source_files():
    if not SOURCE.is_dir():
        raise ValueError(f"Missing Godot example: {SOURCE}")
    files = []
    for current, directories, names in os.walk(SOURCE, followlinks=False):
        current = Path(current)
        directories[:] = sorted(name for name in directories if not excluded(current / name))
        for name in directories:
            if (current / name).is_symlink():
                raise ValueError(f"Resolve source symlink before packaging: {current / name}")
        for name in sorted(names):
            path = current / name
            if excluded(path):
                continue
            if path.is_symlink() or not path.is_file():
                raise ValueError(f"Unsupported source entry: {path}")
            files.append(path)
    return sorted(files, key=lambda path: path.relative_to(SOURCE).as_posix())


def local_reference(value, bundle, origin):
    relative = value.removeprefix("res://")
    path = PurePosixPath(relative)
    if not relative or path.is_absolute() or ".." in path.parts or "\\" in relative or ":" in relative:
        raise ValueError(f"Unsafe or external resource path in {origin}: {value}")
    if path.as_posix() not in bundle:
        raise ValueError(f"Missing bundled dependency in {origin}: {value}")
    return path.as_posix()


def image_source(value, bundle, origin):
    match = INLINE_IMAGE.fullmatch(value)
    if match:
        try:
            data = base64.b64decode(match[2], validate=True)
        except (ValueError, binascii.Error) as error:
            raise ValueError(f"Invalid embedded image in {origin}") from error
        kind = match[1].lower()
        valid = (
            kind == "png" and data.startswith(b"\x89PNG\r\n\x1a\n")
            or kind in {"jpg", "jpeg"} and data.startswith(b"\xff\xd8\xff")
            or kind == "webp" and data.startswith(b"RIFF") and data[8:12] == b"WEBP"
        )
        if not valid:
            raise ValueError(f"Embedded image header does not match its type in {origin}")
        return
    local_reference(value, bundle, origin)


def image_sources(value):
    if isinstance(value, dict):
        for key, child in value.items():
            if key == "src" and isinstance(child, str) and child:
                yield child
            elif isinstance(child, (dict, list)):
                yield from image_sources(child)
    elif isinstance(value, list):
        for child in value:
            yield from image_sources(child)


def validate_bundle(bundle):
    missing = REQUIRED.difference(bundle)
    if missing:
        raise ValueError("Missing required example files: " + ", ".join(sorted(missing)))
    parsed = {name: json.loads(data.decode("utf-8")) for name, data in bundle.items() if name.endswith(".json")}
    manifest, report = parsed["manifest.json"], parsed["report.json"]
    if manifest.get("format") != "atelier-motion-game-consumer" or manifest.get("version") != 1:
        raise ValueError("Unsupported game consumer manifest")
    assets = manifest.get("assets", []) + manifest.get("validation_assets", [])
    if len(assets) != len(set(assets)) or set(assets) != {name for name in bundle if name.endswith(".motion.json")}:
        raise ValueError("Manifest asset list does not match the bundled motion assets")
    for name in assets:
        local_reference(name, bundle, "manifest.json")
        asset = parsed[name]
        if asset.get("format") != "atelier-motion-runtime" or asset.get("version") != 2 or asset.get("renderMode") != "layers":
            raise ValueError(f"Invalid runtime asset: {name}")
        roots = [node for node in asset.get("bones", []) if not node.get("parent")]
        if len(roots) != 1 or roots[0].get("preset", {}).get("type") not in {"character", "effect", "scene", "generic"}:
            raise ValueError(f"Runtime asset has no valid unique preset root: {name}")
        if not asset.get("animations"):
            raise ValueError(f"Runtime asset has no animation: {name}")
        for source in set(image_sources(asset)):
            image_source(source, bundle, name)

    runtime_hash = hashlib.sha256(bundle["motion_player.gd"]).hexdigest()
    if manifest.get("runtime_sha256") != runtime_hash or report.get("runtime_sha256") != runtime_hash:
        raise ValueError("Runtime copy does not match the manifest/native report; run native validation again")
    if report.get("failures") != [] or not isinstance(report.get("checks"), int) or report["checks"] <= 0:
        raise ValueError("Native validation report is missing successful checks or contains failures")
    canonical_runtime = ROOT / "runtime/godot/motion_player.gd"
    if canonical_runtime.is_file() and canonical_runtime.read_bytes() != bundle["motion_player.gd"]:
        raise ValueError("Example runtime differs from the current source runtime; regenerate and validate the example")

    project = bundle["project.godot"].decode("utf-8")
    entry = re.search(r'^run/main_scene\s*=\s*"(res://[^\"]+)"', project, re.MULTILINE)
    if not entry or local_reference(entry[1], bundle, "project.godot") != "game_scene.tscn":
        raise ValueError("Godot main scene is missing or does not point at game_scene.tscn")
    for name, data in bundle.items():
        if Path(name).suffix in {".gd", ".tscn", ".godot"}:
            for resource in RESOURCE_PATH.findall(data.decode("utf-8")):
                local_reference(resource, bundle, name)
    return {"assets": assets, "native_checks": report["checks"], "runtime_sha256": runtime_hash}


def build(output):
    if output.is_relative_to(SOURCE):
        raise ValueError("Output ZIP must be outside the example source directory")
    files = source_files()
    bundle = {path.relative_to(SOURCE).as_posix(): path.read_bytes() for path in files}
    validation = validate_bundle(bundle)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(prefix=output.name + ".", suffix=".tmp", dir=output.parent, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        with zipfile.ZipFile(temporary, "w") as archive:
            for name, data in bundle.items():
                info = zipfile.ZipInfo(PREFIX + name, date_time=FIXED_TIME)
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        size = temporary.stat().st_size
        if size >= MAX_FILE_BYTES:
            raise ValueError(f"Game consumer ZIP is {size:,} bytes; it must be below {MAX_FILE_BYTES:,}")
        with zipfile.ZipFile(temporary) as archive:
            damaged = archive.testzip()
            if damaged:
                raise ValueError(f"ZIP CRC verification failed: {damaged}")
            if set(archive.namelist()) != {PREFIX + name for name in bundle}:
                raise ValueError("ZIP member list differs from the validated source snapshot")
            for name, expected in bundle.items():
                if archive.read(PREFIX + name) != expected:
                    raise ValueError(f"ZIP content differs from its validated input: {name}")
        if source_files() != files or any(path.read_bytes() != bundle[path.relative_to(SOURCE).as_posix()] for path in files):
            raise ValueError("Example changed during packaging; wait for native validation to finish and retry")
        digest = hashlib.sha256(temporary.read_bytes()).hexdigest()
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(json.dumps({"archive": str(output), "entries": len(bundle), "bytes": size,
                      "sha256": digest, "crc_verified": True, **validation}, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT,
                        help="Destination ZIP (default: dist/downloads/godot-game-consumer-v15.zip)")
    args = parser.parse_args()
    try:
        build(args.output.resolve())
    except (OSError, ValueError, TypeError, KeyError, zipfile.BadZipFile) as error:
        print(f"Packaging failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
