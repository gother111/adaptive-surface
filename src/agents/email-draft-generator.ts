// Streams locally generated email bodies into the email_draft surface.
//
// Flow: the deterministic router has already rendered the template draft
// (instant skeleton). When the local model is reachable, this module streams
// a real body for the same intent and replaces the template as text arrives.
// Everything here is best-effort: failures leave the template untouched.

import {
  cancelSurfaceGeneration,
  generateSurfaceText,
  onGenerationChunk,
} from "@/lib/model-intent-api";
import type { GenerateChunkPayload, GenerateSurfaceTextKind } from "@/types/model-intent";

export interface EmailGenerationRequest {
  surfaceId: string;
  kind: GenerateSurfaceTextKind;
  instruction: string;
  model: string | null;
  currentBody: string | null;
  context: string | null;
}

export interface EmailGenerationCallbacks {
  /** Applies streamed body text to the surface (already debounced here). */
  applyBody: (surfaceId: string, body: string, streaming: boolean) => void;
  /** Marks the generation state for status displays. */
  setPhase: (phase: "streaming" | "idle" | "error", error?: string) => void;
}

const FLUSH_INTERVAL_MS = 120;

let activeRequestId: string | null = null;
let unlistenPromise: Promise<() => void> | null = null;
let buffers = new Map<string, { text: string; surfaceId: string; timer: number | null }>();
let callbacksRef: EmailGenerationCallbacks | null = null;

/** Utterances that must never trigger regeneration (reviews/cancellations). */
export function isGenerationSafeUtterance(text: string): boolean {
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (/\b(stop|cancel|undo|do not send|don't send|dont send)\b/.test(normalized)) {
    return false;
  }
  if (/\b(what are you about to do|what will you do|what did you understand|being asked to approve|show me what)\b/.test(normalized)) {
    return false;
  }
  if (/\b(send|export|save|copy)\b/.test(normalized) && /\b(email|draft|this|it)\b/.test(normalized)) {
    return false;
  }
  return true;
}

function ensureListener() {
  if (unlistenPromise) {
    return;
  }

  unlistenPromise = onGenerationChunk(handleChunk);
}

function handleChunk(payload: GenerateChunkPayload) {
  if (payload.requestId !== activeRequestId) {
    return;
  }

  const buffer = buffers.get(payload.requestId);
  if (!buffer) {
    return;
  }

  if (payload.error) {
    flush(payload.requestId, true);
    buffers.delete(payload.requestId);
    activeRequestId = null;
    callbacksRef?.setPhase("error", payload.error);
    return;
  }

  if (payload.delta) {
    buffer.text += payload.delta;
    scheduleFlush(payload.requestId);
  }

  if (payload.done) {
    flush(payload.requestId, true);
    buffers.delete(payload.requestId);
    activeRequestId = null;
    callbacksRef?.setPhase("idle");
  }
}

function scheduleFlush(requestId: string) {
  const buffer = buffers.get(requestId);
  if (!buffer || buffer.timer !== null) {
    return;
  }

  buffer.timer = window.setTimeout(() => {
    buffer.timer = null;
    flush(requestId, false);
  }, FLUSH_INTERVAL_MS);
}

function flush(requestId: string, final: boolean) {
  const buffer = buffers.get(requestId);
  if (!buffer || !callbacksRef) {
    return;
  }
  if (buffer.timer !== null) {
    window.clearTimeout(buffer.timer);
    buffer.timer = null;
  }

  const body = normalizeGeneratedBody(buffer.text);
  if (body) {
    callbacksRef.applyBody(buffer.surfaceId, body, !final);
  }
}

/** Strips stray markdown fences/subject lines a small model might emit. */
export function normalizeGeneratedBody(raw: string): string {
  let text = raw.replace(/^```[a-z]*\n?/i, "").replace(/\n?```\s*$/i, "");
  text = text.replace(/^\s*subject\s*:\s*.*$/im, "");
  return text.replace(/^\n+/, "").trimEnd();
}

/**
 * Starts (or replaces) the streaming generation for an email surface.
 * A newer call supersedes the previous one — stale chunks are dropped by
 * requestId and the backend aborts the superseded stream.
 */
export async function startEmailGeneration(
  request: EmailGenerationRequest,
  callbacks: EmailGenerationCallbacks,
): Promise<void> {
  callbacksRef = callbacks;
  ensureListener();

  const previous = activeRequestId;
  const requestId = crypto.randomUUID();
  activeRequestId = requestId;
  buffers.set(requestId, { text: "", surfaceId: request.surfaceId, timer: null });

  if (previous) {
    const previousBuffer = buffers.get(previous);
    if (previousBuffer?.timer !== null && previousBuffer?.timer !== undefined) {
      window.clearTimeout(previousBuffer.timer);
    }
    buffers.delete(previous);
    void cancelSurfaceGeneration(previous).catch(() => undefined);
  }

  callbacks.setPhase("streaming");

  try {
    await generateSurfaceText({
      requestId,
      kind: request.kind,
      instruction: request.instruction,
      model: request.model,
      currentText: request.currentBody,
      context: request.context,
    });
  } catch (error) {
    if (activeRequestId === requestId) {
      buffers.delete(requestId);
      activeRequestId = null;
      callbacks.setPhase(
        "error",
        error instanceof Error ? error.message : typeof error === "string" ? error : "Local generation failed.",
      );
    }
  }
}

/** Test-only reset of module state. */
export function resetEmailGenerationForTests() {
  activeRequestId = null;
  unlistenPromise = null;
  buffers = new Map();
  callbacksRef = null;
}
