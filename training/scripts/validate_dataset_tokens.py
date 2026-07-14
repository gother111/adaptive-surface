#!/usr/bin/env python3
"""Validate MLX chat-template lengths without changing the training corpus."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from transformers import AutoTokenizer


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--model",
        default="artifacts/training/models/Qwen3-4B-Instruct-2507",
    )
    parser.add_argument("--data", default="training/data/seemless-router")
    parser.add_argument("--max-seq-length", type=int, default=1024)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True)
    summary: dict[str, object] = {
        "model": args.model,
        "maxSeqLength": args.max_seq_length,
        "splits": {},
    }
    violations: list[str] = []

    for split in ("train", "valid", "test"):
        lengths: list[int] = []
        completion_lengths: list[int] = []
        path = Path(args.data) / f"{split}.jsonl"
        with path.open("r", encoding="utf-8") as handle:
            for line_number, line in enumerate(handle, start=1):
                record = json.loads(line)
                messages = record["messages"]
                tokens = tokenizer.apply_chat_template(messages, return_dict=False)
                prompt_tokens = tokenizer.apply_chat_template(
                    messages[:-1], add_generation_prompt=True, return_dict=False
                )
                total = len(tokens)
                completion = total - len(prompt_tokens)
                lengths.append(total)
                completion_lengths.append(completion)
                if total > args.max_seq_length:
                    violations.append(
                        f"{path}:{line_number} {record['exampleId']} has {total} tokens"
                    )
                if completion <= 0:
                    violations.append(
                        f"{path}:{line_number} {record['exampleId']} has no completion tokens"
                    )

        summary["splits"][split] = {
            "examples": len(lengths),
            "minTokens": min(lengths),
            "maxTokens": max(lengths),
            "meanTokens": round(sum(lengths) / len(lengths), 2),
            "minCompletionTokens": min(completion_lengths),
            "maxCompletionTokens": max(completion_lengths),
        }

    print(json.dumps(summary, indent=2))
    if violations:
        raise SystemExit("Token validation failed:\n- " + "\n- ".join(violations))


if __name__ == "__main__":
    main()
