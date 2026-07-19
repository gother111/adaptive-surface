#!/usr/bin/env python3
"""Loopback-only ocr.v1 worker for the pinned Baidu Unlimited-OCR MLX runtime."""

from __future__ import annotations

import argparse
import base64
import binascii
import importlib.metadata
import io
import json
import os
import platform
import re
import resource
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

MODEL_ID = "baidu/Unlimited-OCR"
MODEL_REVISION = "ee63731b6461c8afcdcc7b15352e7d2ffecc2ead"
PROTOCOL_VERSION = "ocr.v1"
PROVIDER = "unlimited-ocr"
RUNTIME_VERSION = "0.6.5"
MAX_REQUEST_BYTES = 30 * 1024 * 1024
MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_PAGES = 100
MAX_OUTPUT_CHARS = 250_000
MAX_IMAGE_PIXELS = 20_000_000
MAX_IMAGE_EDGE = 8192
DEFAULT_IDLE_UNLOAD_SECONDS = 300
OCR_TASK_PROMPT = "document parsing."
NO_REPEAT_NGRAM_SIZE = 35
NO_REPEAT_NGRAM_WINDOW = 128
ALLOWED_MIME_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/tiff",
    "image/webp",
}

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


class ContractError(Exception):
    pass


class Runtime:
    def __init__(self, idle_unload_seconds: int) -> None:
        self._model: Any | None = None
        self._processor: Any | None = None
        self._generate: Any | None = None
        self._apply_chat_template: Any | None = None
        self._inference_lock = threading.Lock()
        self._timer_lock = threading.Lock()
        self._unload_timer: threading.Timer | None = None
        self._idle_unload_seconds = max(30, idle_unload_seconds)
        self._runtime_version = installed_version("mlx-vlm")
        self._snapshot_ready = False

    @property
    def ready(self) -> bool:
        self._snapshot_ready = exact_snapshot_is_cached()
        return (
            self._runtime_version == RUNTIME_VERSION
            and self._snapshot_ready
            and platform.machine() == "arm64"
        )

    @property
    def model_loaded(self) -> bool:
        return self._model is not None

    def status(self) -> dict[str, Any]:
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "provider": PROVIDER,
            "ready": self.ready,
            "modelLoaded": self.model_loaded,
            "modelId": MODEL_ID,
            "modelRevision": MODEL_REVISION,
            "runtimeVersion": self._runtime_version,
            "inferenceMode": "per-page",
            "oneShotMultiPageEnabled": False,
        }

    def recognize(
        self,
        mime_type: str,
        data: bytes,
        max_pages: int,
        max_output_chars: int,
    ) -> dict[str, Any]:
        if not self.ready:
            raise ContractError(
                "The pinned MLX runtime or exact model snapshot is not installed."
            )
        started = time.perf_counter()
        with self._inference_lock:
            self._cancel_unload()
            try:
                self._load_model()
                warnings: list[str] = []
                recognized: list[dict[str, Any]] = []
                remaining_chars = max_output_chars
                pages = self._iter_pages(mime_type, data, max_pages, warnings)
                try:
                    for page_number, image, is_pdf_page in pages:
                        text = clean_ocr_text(self._recognize_image(image, is_pdf_page))
                        if len(text) > remaining_chars:
                            text = text[:remaining_chars]
                            warnings.append("OCR output reached the configured character limit.")
                        recognized.append({"pageNumber": page_number, "text": text})
                        remaining_chars -= len(text)
                        if remaining_chars <= 0:
                            break
                finally:
                    pages.close()
            finally:
                self._schedule_unload()

        return {
            "protocolVersion": PROTOCOL_VERSION,
            "provider": PROVIDER,
            "modelId": MODEL_ID,
            "modelRevision": MODEL_REVISION,
            "pages": recognized,
            "durationMs": round((time.perf_counter() - started) * 1000),
            "warnings": warnings[:10],
            "peakRssMb": round(peak_rss_mb(), 2),
        }

    def _load_model(self) -> None:
        if self._model is not None:
            return
        from mlx_vlm import generate, load
        from mlx_vlm.prompt_utils import apply_chat_template

        self._model, self._processor = load(MODEL_ID, revision=MODEL_REVISION)
        self._generate = generate
        self._apply_chat_template = apply_chat_template

    def _iter_pages(
        self,
        mime_type: str,
        data: bytes,
        max_pages: int,
        warnings: list[str],
    ):
        from PIL import Image, ImageOps

        Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        if mime_type != "application/pdf":
            source = None
            try:
                source = Image.open(io.BytesIO(data))
            except Exception as error:
                raise ContractError("The supplied image could not be decoded.") from error
            frame_count = getattr(source, "n_frames", 1)
            selected_frames = min(frame_count, max_pages)
            if frame_count > selected_frames:
                warnings.append(f"Image was limited to {selected_frames} of {frame_count} frames.")
            source_width, source_height = source.size
            if (
                source_width <= 0
                or source_height <= 0
                or source_width > MAX_IMAGE_EDGE
                or source_height > MAX_IMAGE_EDGE
                or source_width * source_height > MAX_IMAGE_PIXELS
            ):
                source.close()
                raise ContractError("The supplied image exceeded the pixel safety limit.")
            try:
                for index in range(selected_frames):
                    source.seek(index)
                    image = ImageOps.exif_transpose(source).convert("RGB")
                    if not image_dimensions_allowed(image):
                        image.close()
                        raise ContractError("The supplied image exceeded the pixel safety limit.")
                    yield index + 1, image, False
                    image.close()
            finally:
                source.close()
            return

        import fitz

        try:
            document = fitz.open(stream=data, filetype="pdf")
        except Exception as error:
            raise ContractError("The supplied PDF could not be decoded.") from error
        selected_pages = min(len(document), max_pages)
        if len(document) > selected_pages:
            warnings.append(
                f"PDF was limited to {selected_pages} of {len(document)} pages."
            )
        try:
            for index in range(selected_pages):
                page_rect = document[index].rect
                page_area = max(page_rect.width * page_rect.height, 1.0)
                scale = min(200 / 72, (MAX_IMAGE_PIXELS / page_area) ** 0.5)
                scale = max(scale, 0.1)
                matrix = fitz.Matrix(scale, scale)
                pixmap = document[index].get_pixmap(matrix=matrix, alpha=False)
                image = Image.open(io.BytesIO(pixmap.tobytes("png"))).convert("RGB")
                if not image_dimensions_allowed(image):
                    image.close()
                    raise ContractError("The rendered PDF page exceeded the pixel safety limit.")
                try:
                    yield index + 1, image, True
                finally:
                    image.close()
        finally:
            document.close()

    def _recognize_image(self, image: Any, is_pdf_page: bool) -> str:
        assert self._model is not None
        assert self._processor is not None
        assert self._generate is not None
        assert self._apply_chat_template is not None
        prompt = self._apply_chat_template(
            self._processor,
            self._model.config,
            OCR_TASK_PROMPT,
            num_images=1,
        )
        kwargs: dict[str, Any] = {
            "model": self._model,
            "processor": self._processor,
            "image": image,
            "prompt": prompt,
            "max_tokens": 32768,
            "temperature": 0.0,
            "verbose": False,
            "logits_processors": [
                SlidingWindowNoRepeatNgramProcessor(
                    NO_REPEAT_NGRAM_SIZE,
                    NO_REPEAT_NGRAM_WINDOW,
                )
            ],
        }
        if is_pdf_page:
            kwargs.update(cropping=False, image_size=1024, base_size=1024)
        else:
            kwargs.update(cropping=True, image_size=640, base_size=1024)
        result = self._generate(**kwargs)
        return str(result.text)

    def _cancel_unload(self) -> None:
        with self._timer_lock:
            if self._unload_timer is not None:
                self._unload_timer.cancel()
                self._unload_timer = None

    def _schedule_unload(self) -> None:
        with self._timer_lock:
            if self._unload_timer is not None:
                self._unload_timer.cancel()
            self._unload_timer = threading.Timer(
                self._idle_unload_seconds,
                self._unload_if_idle,
            )
            self._unload_timer.daemon = True
            self._unload_timer.start()

    def _unload_if_idle(self) -> None:
        if not self._inference_lock.acquire(blocking=False):
            self._schedule_unload()
            return
        try:
            self._model = None
            self._processor = None
            self._generate = None
            self._apply_chat_template = None
            try:
                import mlx.core as mx

                mx.clear_cache()
            except Exception:
                pass
        finally:
            self._inference_lock.release()


class SlidingWindowNoRepeatNgramProcessor:
    """Bound repeated n-grams in the same sliding window as Baidu's reference."""

    def __init__(self, ngram_size: int, window: int) -> None:
        self.ngram_size = ngram_size
        self.window = window

    def __call__(self, input_ids: Any, scores: Any) -> Any:
        import mlx.core as mx

        sequence = input_ids.tolist()
        if sequence and isinstance(sequence[0], list):
            sequence = sequence[-1]
        if len(sequence) < self.ngram_size:
            return scores
        search_start = max(0, len(sequence) - self.window)
        search_end = len(sequence) - self.ngram_size + 1
        if search_end <= search_start:
            return scores
        current_prefix = tuple(sequence[-(self.ngram_size - 1) :])
        banned: set[int] = set()
        for index in range(search_start, search_end):
            ngram = sequence[index : index + self.ngram_size]
            if tuple(ngram[:-1]) == current_prefix:
                banned.add(int(ngram[-1]))
        if not banned:
            return scores
        indices = mx.array(sorted(banned))
        return scores.at[:, indices].add(-float("inf"))

class Handler(BaseHTTPRequestHandler):
    runtime: Runtime

    def do_GET(self) -> None:  # noqa: N802
        if self.path != "/v1/status":
            self._send_error(HTTPStatus.NOT_FOUND, "Unknown endpoint.")
            return
        self._send_json(HTTPStatus.OK, self.runtime.status())

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/v1/ocr":
            self._send_error(HTTPStatus.NOT_FOUND, "Unknown endpoint.")
            return
        try:
            request = self._read_request()
            result = self.runtime.recognize(
                request["mimeType"],
                request["data"],
                request["maxPages"],
                request["maxOutputChars"],
            )
            self._send_json(HTTPStatus.OK, result)
        except ContractError as error:
            self._send_error(HTTPStatus.BAD_REQUEST, str(error))
        except Exception:
            self._send_error(
                HTTPStatus.INTERNAL_SERVER_ERROR,
                "The local OCR provider failed without retaining the request.",
            )

    def _read_request(self) -> dict[str, Any]:
        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            raise ContractError("Content-Length is required.")
        try:
            length = int(raw_length)
        except ValueError as error:
            raise ContractError("Content-Length is invalid.") from error
        if length <= 0 or length > MAX_REQUEST_BYTES:
            raise ContractError("Request exceeded the bounded request size.")
        try:
            payload = json.loads(self.rfile.read(length))
        except Exception as error:
            raise ContractError("Request JSON is invalid.") from error
        if not isinstance(payload, dict) or set(payload) != {
            "protocolVersion",
            "mimeType",
            "dataBase64",
            "maxPages",
            "maxOutputChars",
        }:
            raise ContractError("Request did not match the closed ocr.v1 schema.")
        if payload["protocolVersion"] != PROTOCOL_VERSION:
            raise ContractError("Request protocol version is unsupported.")
        mime_type = payload["mimeType"]
        if mime_type not in ALLOWED_MIME_TYPES:
            raise ContractError("Request MIME type is unsupported.")
        try:
            data = base64.b64decode(payload["dataBase64"], validate=True)
        except (ValueError, TypeError, binascii.Error) as error:
            raise ContractError("Request file payload is invalid.") from error
        if not data or len(data) > MAX_FILE_BYTES:
            raise ContractError("Request file exceeded the bounded file size.")
        max_pages = bounded_integer(payload["maxPages"], 1, MAX_PAGES, "maxPages")
        max_output_chars = bounded_integer(
            payload["maxOutputChars"], 1, MAX_OUTPUT_CHARS, "maxOutputChars"
        )
        return {
            "mimeType": mime_type,
            "data": data,
            "maxPages": max_pages,
            "maxOutputChars": max_output_chars,
        }

    def _send_error(self, status: HTTPStatus, message: str) -> None:
        self._send_json(
            status,
            {"error": message, "protocolVersion": PROTOCOL_VERSION},
        )

    def _send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status.value)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, _format: str, *_args: Any) -> None:
        # Requests can contain private document bytes, so the worker emits no access log.
        return


def installed_version(distribution: str) -> str:
    try:
        return importlib.metadata.version(distribution)
    except importlib.metadata.PackageNotFoundError:
        return "missing"


def exact_snapshot_is_cached() -> bool:
    try:
        from huggingface_hub import snapshot_download

        snapshot = snapshot_download(
            repo_id=MODEL_ID,
            revision=MODEL_REVISION,
            local_files_only=True,
        )
        weight_path = os.path.join(snapshot, "model-00001-of-000001.safetensors")
        return os.path.isfile(weight_path) and os.path.getsize(weight_path) == 6_672_547_120
    except Exception:
        return False


def bounded_integer(value: Any, minimum: int, maximum: int, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ContractError(f"{label} must be an integer.")
    if value < minimum or value > maximum:
        raise ContractError(f"{label} is outside the allowed range.")
    return value


def image_dimensions_allowed(image: Any) -> bool:
    width, height = image.size
    return (
        width > 0
        and height > 0
        and width <= MAX_IMAGE_EDGE
        and height <= MAX_IMAGE_EDGE
        and width * height <= MAX_IMAGE_PIXELS
    )


def clean_ocr_text(value: str) -> str:
    value = re.sub(r"^(?:\s*\d{1,3}\.\s*){3,}\n?", "", value)
    value = re.sub(r"^(?:\s*100%\s*){3,}\n?", "", value)
    value = re.sub(r"<\|det\|>.*?<\|/det\|>", "", value, flags=re.DOTALL)
    value = value.replace("<PAGE>", "\n\n")
    for marker in (
        "<｜begin▁of▁sentence｜>",
        "<｜end▁of▁sentence｜>",
        "<｜▁pad▁｜>",
    ):
        value = value.replace(marker, "")
    return "".join(
        character
        for character in value
        if character in "\n\r\t" or not is_control_character(character)
    ).replace("\r\n", "\n").replace("\r", "\n").strip()


def is_control_character(character: str) -> bool:
    codepoint = ord(character)
    return codepoint < 32 or 0x7F <= codepoint <= 0x9F


def peak_rss_mb() -> float:
    value = float(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    if sys.platform == "darwin":
        return value / (1024 * 1024)
    return value / 1024


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=11436)
    parser.add_argument(
        "--idle-unload-seconds",
        type=int,
        default=DEFAULT_IDLE_UNLOAD_SECONDS,
    )
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "::1", "localhost"}:
        raise SystemExit("Unlimited OCR worker may bind only to loopback.")
    Handler.runtime = Runtime(args.idle_unload_seconds)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    server.serve_forever(poll_interval=0.5)


if __name__ == "__main__":
    main()
