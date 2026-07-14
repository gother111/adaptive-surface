"""Build a deterministic MLX mixed-precision routing candidate.

Only the lower transformer blocks are quantized. The upper 24 blocks, where
the selected Seemless LoRA was applied, plus embeddings and the language head
remain BF16. This is an experimental deployment candidate, never an in-place
replacement for the selected BF16 checkpoint.
"""

from __future__ import annotations

import argparse
import re

from mlx_lm.convert import convert


LAYER_PATH = re.compile(r"(?:^|\.)layers\.(\d+)(?:\.|$)")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--quantize-layers-below", required=True, type=int)
    parser.add_argument("--group-size", type=int, default=64)
    parser.add_argument("--bits", type=int, default=8)
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    def quantize_lower_blocks(path: str, _module: object) -> bool:
        match = LAYER_PATH.search(path)
        return bool(match and int(match.group(1)) < args.quantize_layers_below)

    convert(
        hf_path=args.input,
        mlx_path=args.output,
        quantize=True,
        q_group_size=args.group_size,
        q_bits=args.bits,
        q_mode="affine",
        quant_predicate=quantize_lower_blocks,
    )


if __name__ == "__main__":
    main()
