#!/usr/bin/env python3
"""Verify the pinned still readers against a controlled A/C fixture (Python 3.11+)."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import tomllib
import traceback
import zlib

REFERENCES = Path.home() / "YeeBois/references/dataset-curation-inspiration"
AI_TOOLKIT = "012d09f68c139275d40f347c97ecabcd4770ce6d"
MUSUBI = "f8a1b03794a49239a3539015075f5123d6c07d66"
H3_ADAPTER = (
    "ostris/minimax_h3_training_adapter/minimax_h3_image_training_adapter_v1.safetensors"
)
IDS = {"A", "C"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_fixture(root):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    samples = []
    for sample, rgb in [("A", (20, 70, 140)), ("C", (150, 90, 30))]:
        size = 1024
        png = (
            b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">2I5B", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress((b"\0" + bytes(rgb) * size) * size))
            + chunk(b"IEND", b"")
        )
        row = {
            "id": sample,
            "sha256": hashlib.sha256(png).hexdigest(),
            "h3": f"vbx7 observes the café tile {sample}.",
            "krea": f"vbx7, synthetic café tile {sample}",
        }
        samples.append(row)
        for profile, key in [("h3-image", "h3"), ("krea-raw", "krea")]:
            train = root / profile / "train"
            train.mkdir(parents=True, exist_ok=True)
            (train / f"{sample}.png").write_bytes(png)
            (train / f"{sample}.txt").write_text(row[key], encoding="utf-8")
    (root / "manifest.json").write_text(json.dumps({"samples": samples}), encoding="utf-8")
    h3 = {
        "model": {
            "arch": "minimax_h3_image",
            "name_or_path": "Comfy-Org/MiniMax-H3-Image",
            "assistant_lora_path": H3_ADAPTER,
        },
        "datasets": [{"folder_path": "train", "caption_ext": "txt", "resolution": 1024}],
    }
    (root / "h3-image/process-fragment.yaml").write_text(
        json.dumps({"job": "extension", "config": {"name": "test", "process": [h3]}}),
        encoding="utf-8",
    )
    (root / "krea-raw/dataset.toml").write_text(
        '[general]\nresolution = [1024, 1024]\nbatch_size = 1\n'
        'caption_extension = ".txt"\nenable_bucket = true\nbucket_no_upscale = true\n'
        '[[datasets]]\nimage_directory = "train"\ncache_directory = "cache"\n',
        encoding="utf-8",
    )


def checked_path(config_dir, root, value, expected):
    path = Path(value)
    candidates = [path] if path.is_absolute() else [config_dir / path, root / path]
    require(any(p.resolve() == expected for p in candidates), f"expected path {expected}, got {value!r}")


def fixture_file(root, relative):
    path = root / relative
    require(path.resolve() == path and path.is_file(), f"expected a regular fixture file at {path}")
    return path


def check_fixture(root):
    manifest = read_json(fixture_file(root, "manifest.json"))["samples"]
    samples = {row["id"]: row for row in manifest}
    require(len(manifest) == 2 and samples.keys() == IDS, "manifest must contain A and C once each")
    for row in manifest:
        require(re.fullmatch(r"[0-9a-fA-F]{64}", row["sha256"]), "expected plain SHA-256 hex")
        row["sha256"] = row["sha256"].lower()
    for profile, key in [("h3-image", "h3"), ("krea-raw", "krea")]:
        train = root / profile / "train"
        require(train.resolve() == train, f"{train} must be inside the fixture")
        names = {f"{sample}.{ext}" for sample in IDS for ext in ("png", "txt")}
        actual = {p.name for p in train.iterdir()}
        require(actual == names, f"{profile}: missing {sorted(names - actual)}, extra {sorted(actual - names)}")
        for sample, row in samples.items():
            image, sidecar = (train / f"{sample}.{ext}" for ext in ("png", "txt"))
            require(all(p.is_file() and not p.is_symlink() for p in (image, sidecar)),
                    f"{profile}/{sample}: expected regular fixture files")
            require(digest(image) == row["sha256"], f"{profile}/{sample}: SHA-256 mismatch")
            require(sidecar.read_bytes().decode("utf-8") == row[key] and row[key].strip(),
                    f"{profile}/{sample}: sidecar differs from approved caption or is blank")

    h3_dir = root / "h3-image"
    processes = read_json(fixture_file(root, "h3-image/process-fragment.yaml"))["config"]["process"]
    require(len(processes) == 1, "expected exactly one H3 process")
    h3 = processes[0]
    require(h3["model"]["arch"] == "minimax_h3_image", "expected the H3 Image architecture")
    require(h3["model"]["assistant_lora_path"] == H3_ADAPTER, "expected the H3 Image v1 adapter")
    require(len(h3["datasets"]) == 1, "expected exactly one H3 dataset")
    dataset = h3["datasets"][0]
    checked_path(h3_dir, root, dataset["folder_path"], h3_dir / "train")
    require(not dataset.get("dataset_path"), "expected H3 folder input")
    require(dataset["caption_ext"] in ("txt", ".txt"), "expected H3 .txt captions")

    krea_dir = root / "krea-raw"
    krea = tomllib.loads(fixture_file(root, "krea-raw/dataset.toml").read_text(encoding="utf-8"))
    require(len(krea["datasets"]) == 1, "expected exactly one Krea dataset")
    dataset = krea["datasets"][0]
    checked_path(krea_dir, root, dataset["image_directory"], krea_dir / "train")
    cache = krea_dir / dataset["cache_directory"]
    # Also accept a root-relative path such as krea-raw/cache.
    if cache.parent != krea_dir:
        cache = root / dataset["cache_directory"]
    require(cache.parent == krea_dir and cache.name != "train" and cache.resolve() == cache,
            "expected a separate Krea cache")
    require(not cache.exists() or (cache.is_dir() and not any(cache.iterdir())), "Krea cache is not empty")
    extension = dataset.get("caption_extension", krea.get("general", {}).get("caption_extension"))
    require(extension == ".txt", "expected Krea .txt captions")
    require(not dataset.get("control_directory") and not dataset.get("image_jsonl_file"),
            "expected Krea input from the still directory only")
    return samples, h3


def check_pin(clone, revision):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(clone), *args], text=True).strip()

    require(git("rev-parse", "HEAD") == revision, f"{clone}: expected revision {revision}")
    require(not git("status", "--porcelain", "--untracked-files=all"), f"{clone}: checkout is dirty")


def check_rows(train, rows, samples, profile):
    found = set()
    for path, caption in rows:
        path = Path(path)
        sample = path.stem
        require(sample in samples and sample not in found and path == train / f"{sample}.png",
                f"{profile}: unexpected or repeated reader path {path}")
        require(digest(path) == samples[sample]["sha256"], f"{profile}/{sample}: reader path digest differs")
        require(caption == samples[sample][profile], f"{profile}/{sample}: loaded caption differs")
        found.add(sample)
    require(found == IDS, f"{profile}: expected A/C, got {sorted(found)}")


def read_h3(root, scratch, process):
    from extensions_built_in.diffusion_models.minimax_h3.minimax_h3_image import MinimaxH3ImageModel
    from toolkit.config_modules import DatasetConfig, ModelConfig, preprocess_dataset_raw_config
    from toolkit.data_loader import AiToolkitDataset

    train = scratch / "h3"
    shutil.copytree(root / "h3-image/train", train)
    configs = preprocess_dataset_raw_config(process["datasets"])
    require(len(configs) == 1, "H3 preprocessing expanded the dataset")
    require(not configs[0].get("random_triggers"), "expected deterministic H3 captions")
    config = DatasetConfig(**{
        **configs[0], "folder_path": str(train),
        "cache_latents": False, "cache_latents_to_disk": False,
        "cache_clip_vision_to_disk": False, "cache_text_embeddings": False,
        "cache_tensors_to_disk": False,
    })
    require(config.num_repeats == 1 and config.num_frames == 1 and not any([
        config.auto_frame_count, config.flip_x, config.flip_y, config.random_crop,
        config.random_scale, config.augments, config.augmentations, config.controls,
        config.control_path, config.control_from_same_folder, config.mask_path,
        config.inpaint_path, config.unconditional_path,
        config.shuffle_tokens, config.caption_dropout_rate, config.token_dropout_rate,
    ]), "expected deterministic H3 still input")
    model = MinimaxH3ImageModel("cpu", ModelConfig(**process["model"]))
    # The dataset inspects these slots before the model has loaded any weights.
    model.vae = model.model = None
    dataset = AiToolkitDataset(config, batch_size=1, sd=model)
    for index in range(len(dataset.file_list)):
        item = dataset._get_single_item(index)
        require(item.tensor is not None, "H3 reader did not return image pixels")
        yield item.path, item.caption


def read_krea(root, scratch):
    from musubi_tuner.dataset.architectures import ARCHITECTURE_KREA2
    from musubi_tuner.dataset.config_utils import (
        BlueprintGenerator, ConfigSanitizer, generate_dataset_group_by_blueprint, load_user_config,
    )

    train = scratch / "krea"
    shutil.copytree(root / "krea-raw/train", train)
    config = load_user_config(root / "krea-raw/dataset.toml")
    config["datasets"][0].update(image_directory=str(train), cache_directory=str(scratch / "krea-cache"))
    blueprint = BlueprintGenerator(ConfigSanitizer()).generate(
        config, argparse.Namespace(), architecture=ARCHITECTURE_KREA2,
    )
    dataset, = generate_dataset_group_by_blueprint(blueprint.dataset_group).datasets
    require(dataset.num_repeats == 1 and not dataset.has_control and not dataset.multiple_target,
            "expected deterministic Krea still input")
    source = dataset.datasource
    for index in range(len(source)):
        path, images, caption, _ = source.get_image_data(index)
        try:
            image, = images
            image.load()
        finally:
            for image in images:
                image.close()
        yield path, caption


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export_root", type=Path, nargs="?", help="controlled A/C export (default: generate one)")
    parser.add_argument("--ai-toolkit", type=Path, default=REFERENCES / "ai-toolkit")
    parser.add_argument("--musubi", type=Path, default=REFERENCES / "musubi-tuner")
    parser.add_argument("--parse-only", action="store_true", help="check fixture only, with no reader proof")
    args = parser.parse_args()
    sys.dont_write_bytecode = True
    with tempfile.TemporaryDirectory(prefix="vidbee-still-readers-") as temp:
        scratch = Path(temp).resolve()
        root = args.export_root.resolve() if args.export_root else scratch / "fixture"
        if not args.export_root:
            write_fixture(root)
        try:
            samples, process = check_fixture(root)
        except (OSError, ValueError, KeyError, TypeError) as error:
            print(f"FIXTURE FAILED: {error}", file=sys.stderr)
            return 1
        print("FIXTURE PASS: JSON/TOML, A/C sidecars and SHA-256", flush=True)
        if args.parse_only:
            print("PARSE ONLY: fixture validation complete")
            return 0

        os.environ.update(
            ACCELERATE_USE_CPU="true", CUDA_VISIBLE_DEVICES="", HF_HUB_OFFLINE="1",
            TRANSFORMERS_OFFLINE="1", NO_ALBUMENTATIONS_UPDATE="1", HF_HOME=str(scratch / "hf"),
            HF_HUB_DISABLE_TELEMETRY="1",
        )
        failed = False
        for profile, clone, revision, source_dir, read in [
            ("h3", args.ai_toolkit.resolve(), AI_TOOLKIT, ".", lambda: read_h3(root, scratch, process)),
            ("krea", args.musubi.resolve(), MUSUBI, "src", lambda: read_krea(root, scratch)),
        ]:
            sys.path.insert(0, str(clone / source_dir))
            try:
                check_pin(clone, revision)
                check_rows(scratch / profile, read(), samples, profile)
                print(f"READER PASS: {profile} {revision}, exactly A/C with matching bytes and captions", flush=True)
            except Exception:
                print(f"READER FAILED: {profile} {revision}", file=sys.stderr, flush=True)
                traceback.print_exc()
                failed = True
            finally:
                sys.path.pop(0)
        return int(failed)


if __name__ == "__main__":
    sys.exit(main())
