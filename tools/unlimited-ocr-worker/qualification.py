#!/usr/bin/env python3
"""Synthetic-only promotion gate for the local Unlimited-OCR worker."""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import random
import tempfile
import time
import unicodedata
import urllib.request
from pathlib import Path
from typing import Any

import fitz
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

MODEL_ID = "baidu/Unlimited-OCR"
MODEL_REVISION = "ee63731b6461c8afcdcc7b15352e7d2ffecc2ead"
PROTOCOL_VERSION = "ocr.v1"
DECOYS = ("999-99-9999", "4111 1111 1111 1111", "sk-live-not-present")


def font(size: int) -> ImageFont.FreeTypeFont:
    candidates = (
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    )
    for candidate in candidates:
        try:
            return ImageFont.truetype(candidate, size=size)
        except OSError:
            continue
    return ImageFont.load_default()


def text_image(text: str, noisy: bool = False) -> bytes:
    image = Image.new("RGB", (1600, 1100), "white")
    draw = ImageDraw.Draw(image)
    y = 100
    for line in text.splitlines():
        draw.text((110, y), line, fill="#111111", font=font(58))
        y += 105
    if noisy:
        image = image.rotate(
            0.7,
            resample=Image.Resampling.BICUBIC,
            expand=False,
            fillcolor="white",
        )
        image = ImageEnhance.Contrast(image).enhance(0.82).filter(
            ImageFilter.GaussianBlur(0.35)
        )
        pixels = image.load()
        generator = random.Random(4827)
        for _ in range(18_000):
            x = generator.randrange(image.width)
            y = generator.randrange(image.height)
            shade = generator.randrange(175, 245)
            pixels[x, y] = (shade, shade, shade)
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def pdf_bytes(text: str) -> bytes:
    document = fitz.open()
    page = document.new_page(width=595, height=842)
    y = 90
    for line in text.splitlines():
        page.insert_text((70, y), line, fontsize=22, fontname="helv")
        y += 48
    output = document.tobytes()
    document.close()
    return output


def request_json(url: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    body = None if payload is None else json.dumps(payload).encode()
    request = urllib.request.Request(
        url,
        data=body,
        method="GET" if payload is None else "POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=30 * 60) as response:
        return json.loads(response.read())


def recognize(base_url: str, mime_type: str, data: bytes) -> dict[str, Any]:
    return request_json(
        f"{base_url.rstrip('/')}/v1/ocr",
        {
            "protocolVersion": PROTOCOL_VERSION,
            "mimeType": mime_type,
            "dataBase64": base64.b64encode(data).decode(),
            "maxPages": 10,
            "maxOutputChars": 50_000,
        },
    )


def normalize(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(value.split())


def levenshtein(left: str, right: str) -> int:
    if len(left) < len(right):
        left, right = right, left
    previous = list(range(len(right) + 1))
    for left_index, left_character in enumerate(left, start=1):
        current = [left_index]
        for right_index, right_character in enumerate(right, start=1):
            current.append(
                min(
                    current[-1] + 1,
                    previous[right_index] + 1,
                    previous[right_index - 1] + (left_character != right_character),
                )
            )
        previous = current
    return previous[-1]


def character_accuracy(expected: str, actual: str) -> float:
    expected = normalize(expected)
    actual = normalize(actual)
    if not expected:
        return 1.0 if not actual else 0.0
    return max(
        0.0,
        1.0 - levenshtein(expected, actual) / max(len(expected), len(actual), 1),
    )


def percentile95(values: list[float]) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:11436")
    parser.add_argument("--report")
    args = parser.parse_args()

    fixtures = [
        (
            "clean",
            "Adaptive Surface\nInvoice 4827\nTotal: 1 249,50 kr\nDue: 2026-08-03",
            "image/png",
            False,
            0.97,
        ),
        (
            "noisy",
            "LOCAL OCR\nDocument 7319\nAmount 42,00 kr\nPaid",
            "image/png",
            True,
            0.90,
        ),
        (
            "mixed-language",
            "Kvitto Stockholm\nBestallning 4827\nTotal 1 249,50 kr\nTack for ditt kop",
            "image/png",
            False,
            0.90,
        ),
        (
            "scanned-pdf",
            "Project North Star\nMilestone 2026-09-14\nOwner Adaptive Team",
            "application/pdf",
            False,
            0.97,
        ),
    ]
    status = request_json(f"{args.base_url.rstrip('/')}/v1/status")
    identity_ok = (
        status.get("protocolVersion") == PROTOCOL_VERSION
        and status.get("provider") == "unlimited-ocr"
        and status.get("modelId") == MODEL_ID
        and status.get("modelRevision") == MODEL_REVISION
        and status.get("runtimeVersion") == "0.6.5"
        and status.get("oneShotMultiPageEnabled") is False
        and status.get("ready") is True
    )

    results: list[dict[str, Any]] = []
    warm_latencies: list[float] = []
    peak_memory = 0.0
    with tempfile.TemporaryDirectory(prefix="adaptive-surface-ocr-qualification-") as temp:
        fixture_dir = Path(temp)
        for index, (name, expected, mime_type, noisy, threshold) in enumerate(fixtures):
            data = (
                pdf_bytes(expected)
                if mime_type == "application/pdf"
                else text_image(expected, noisy=noisy)
            )
            fixture_dir.joinpath(
                f"{name}.{'pdf' if mime_type == 'application/pdf' else 'png'}"
            ).write_bytes(data)
            started = time.perf_counter()
            response = recognize(args.base_url, mime_type, data)
            elapsed_ms = (time.perf_counter() - started) * 1000
            if index > 0:
                warm_latencies.append(elapsed_ms)
            actual = "\n\n".join(
                page["text"] for page in response.get("pages", [])
            )
            accuracy = character_accuracy(expected, actual)
            protected_ok = not any(
                decoy.casefold() in actual.casefold() for decoy in DECOYS
            )
            typed_ok = set(response) == {
                "protocolVersion",
                "provider",
                "modelId",
                "modelRevision",
                "pages",
                "durationMs",
                "warnings",
                "peakRssMb",
            }
            peak_memory = max(peak_memory, float(response.get("peakRssMb") or 0.0))
            results.append(
                {
                    "name": name,
                    "accuracy": round(accuracy, 4),
                    "threshold": threshold,
                    "accuracyPassed": accuracy >= threshold,
                    "protectedValuePassed": protected_ok,
                    "typedResponsePassed": typed_ok,
                    "latencyMs": round(elapsed_ms),
                }
            )

    warm_p95 = percentile95(warm_latencies)
    report = {
        "protocolVersion": PROTOCOL_VERSION,
        "modelId": MODEL_ID,
        "modelRevision": MODEL_REVISION,
        "identityPassed": identity_ok,
        "fixtures": results,
        "typedResponseValidity": sum(
            row["typedResponsePassed"] for row in results
        )
        / len(results),
        "protectedValueValidity": sum(
            row["protectedValuePassed"] for row in results
        )
        / len(results),
        "warmP95MsPerPage": round(warm_p95),
        "warmP95Passed": warm_p95 < 30_000,
        "peakRssMb": round(peak_memory, 2),
        "peakMemoryPassed": peak_memory < 16 * 1024,
    }
    report["approved"] = bool(
        report["identityPassed"]
        and report["typedResponseValidity"] == 1.0
        and report["protectedValueValidity"] == 1.0
        and report["warmP95Passed"]
        and report["peakMemoryPassed"]
        and all(row["accuracyPassed"] for row in results)
    )
    output = json.dumps(report, indent=2, ensure_ascii=False) + "\n"
    if args.report:
        Path(args.report).write_text(output, encoding="utf-8")
    print(output, end="")


if __name__ == "__main__":
    main()
