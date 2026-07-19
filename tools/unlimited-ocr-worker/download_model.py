#!/usr/bin/env python3
"""Download and verify the exact Unlimited-OCR snapshot approved by the app."""

from __future__ import annotations

import hashlib
from pathlib import Path

from huggingface_hub import snapshot_download

MODEL_ID = "baidu/Unlimited-OCR"
MODEL_REVISION = "ee63731b6461c8afcdcc7b15352e7d2ffecc2ead"
WEIGHTS_SHA256 = "2bc48a7a110061ea58fff65d3169367eebe3aee371ca6968dc2219c1b2855fc6"
WEIGHTS_BYTES = 6_672_547_120


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(8 * 1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    snapshot = Path(
        snapshot_download(repo_id=MODEL_ID, revision=MODEL_REVISION)
    )
    candidates = [
        path
        for path in snapshot.rglob("*.safetensors")
        if path.stat().st_size == WEIGHTS_BYTES
    ]
    if len(candidates) != 1:
        raise SystemExit(
            f"Expected one {WEIGHTS_BYTES}-byte safetensors file, found {len(candidates)}."
        )
    actual = sha256(candidates[0])
    if actual != WEIGHTS_SHA256:
        raise SystemExit(
            f"Unlimited-OCR weights digest mismatch: expected {WEIGHTS_SHA256}, got {actual}."
        )
    print(f"verified model={MODEL_ID} revision={MODEL_REVISION} sha256={actual}")


if __name__ == "__main__":
    main()
