#!/usr/bin/env python3
"""Build the committed Live2D bundles under public/live2d from resources/live2d/<id>."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SOURCE_ROOT = ROOT / "resources" / "live2d"
OUTPUT_ROOT = ROOT / "public" / "live2d"
MODEL_FILE = "model0.json"


def natural_key(name: str) -> tuple[int, object]:
    return (0, int(name)) if name.isdigit() else (1, name)


def available_models() -> list[str]:
    if not SOURCE_ROOT.is_dir():
        raise SystemExit(f"missing source directory: {SOURCE_ROOT}")
    return sorted(
        (path.name for path in SOURCE_ROOT.iterdir() if (path / MODEL_FILE).is_file()),
        key=natural_key,
    )


def referenced_files(model: dict) -> list[str]:
    references = model.get("FileReferences") or {}
    files: list[str] = []
    for key in ("Moc", "Physics", "Pose", "UserData", "DisplayInfo"):
        value = references.get(key)
        if isinstance(value, str) and value.strip():
            files.append(value)

    physics_v2 = references.get("PhysicsV2")
    if isinstance(physics_v2, dict):
        value = physics_v2.get("File")
        if isinstance(value, str) and value.strip():
            files.append(value)

    for expression in references.get("Expressions") or []:
        value = expression.get("File") if isinstance(expression, dict) else None
        if isinstance(value, str) and value.strip():
            files.append(value)

    for motions in (references.get("Motions") or {}).values():
        for motion in motions or []:
            if not isinstance(motion, dict):
                continue
            value = motion.get("File")
            if isinstance(value, str) and value.strip():
                files.append(value)

    return list(dict.fromkeys(files))


def strip_sound_references(model: dict) -> None:
    # The mascot renders muted (volume 0) and has no sound controls; drop audio so it is neither copied nor fetched.
    references = model.get("FileReferences") or {}
    for motions in (references.get("Motions") or {}).values():
        for motion in motions or []:
            if isinstance(motion, dict):
                motion.pop("Sound", None)


def prepare_actions(model: dict) -> None:
    # Reserve Idle for Cubism autoplay. The web client schedules RelaxedIdle after a pause.
    motions = model["FileReferences"]["Motions"]
    commands = {}
    for group, entries in list(motions.items()):
        if not any(entry.get("File") for entry in entries):
            if not all(entry.get("Expression") or entry.get("VarFloats") for entry in entries):
                raise ValueError(f"unsupported empty motion in {group}")
            commands[group] = motions.pop(group)
        elif not all(entry.get("File") for entry in entries):
            raise ValueError(f"mixed command and file indices in {group}")
        elif group in ("Tick2", "Tick3"):
            if "RelaxedIdle" in motions:
                raise ValueError("multiple idle groups")
            motions["RelaxedIdle"] = motions.pop(group)
    model["Commands"] = commands


def resize_texture(source: Path, destination: Path, size: int, quality: int) -> None:
    with Image.open(source) as image:
        image = image.convert("RGBA")
        ratio = size / max(image.size)
        target = (max(1, round(image.width * ratio)), max(1, round(image.height * ratio)))
        image.resize(target, Image.Resampling.LANCZOS).save(destination, "WEBP", quality=quality, method=6)


def build_model(model_id: str, size: int, quality: int) -> None:
    source = SOURCE_ROOT / model_id
    output = OUTPUT_ROOT / model_id
    source_model = source / MODEL_FILE
    output_model = f"{model_id}.model3.json"

    if not source_model.is_file():
        raise SystemExit(f"missing source model: {source_model}")

    model = json.loads(source_model.read_text(encoding="utf-8"))
    strip_sound_references(model)
    prepare_actions(model)
    references = model.get("FileReferences") or {}
    textures = [value for value in references.get("Textures") or [] if isinstance(value, str) and value.strip()]
    if not textures:
        raise SystemExit(f"{model_id}: model has no texture reference")

    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)

    for relative in referenced_files(model):
        source_file = source / relative
        if not source_file.is_file():
            raise SystemExit(f"{model_id}: referenced file is missing: {source_file}")
        destination = output / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source_file, destination)

    texture_outputs = []
    for relative in textures:
        source_file = source / relative
        if not source_file.is_file():
            raise SystemExit(f"{model_id}: referenced texture is missing: {source_file}")
        destination = output / f"{Path(relative).stem}.webp"
        resize_texture(source_file, destination, size, quality)
        texture_outputs.append(destination.name)
    references["Textures"] = texture_outputs

    (output / output_model).write_text(
        json.dumps(model, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    files = sorted(output.rglob("*"))
    total = 0
    print(f"== {model_id}")
    for file in files:
        if not file.is_file():
            continue
        file_size = file.stat().st_size
        total += file_size
        print(f"{file_size / 1024:8.1f} KiB  {file.relative_to(output).as_posix()}")
    print(f"{total / 1024 / 1024:8.2f} MiB  total")


def main() -> None:
    models = available_models()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ids", nargs="*", metavar="model",
                        help=f"model ids to build (default: all of {', '.join(models)})")
    parser.add_argument("--size", type=int, default=1024, help="longest texture edge in pixels (default: 1024)")
    parser.add_argument("--quality", type=int, default=90, help="WebP quality (default: 90)")
    args = parser.parse_args()

    unknown = [model_id for model_id in args.ids if model_id not in models]
    if unknown:
        parser.error(f"unknown model(s): {', '.join(unknown)}; available: {', '.join(models)}")

    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    for model_id in args.ids or models:
        build_model(model_id, args.size, args.quality)


if __name__ == "__main__":
    main()
