import { describe, expect, it } from "vitest";
import {
  appendRingBuffer,
  MAX_CAPTURE_QUEUE_ENTRIES,
  queueAfterDeliveryAttempt,
} from "../../adaptive-surface-browser/src/storage";

describe("browser companion storage queue", () => {
  it("appends captures while keeping only the newest 50 entries", () => {
    const existing = Array.from({ length: MAX_CAPTURE_QUEUE_ENTRIES }, (_, index) => ({ id: `capture-${index}` }));
    const next = { id: "capture-new" };

    const queue = appendRingBuffer(existing, next);

    expect(queue).toHaveLength(MAX_CAPTURE_QUEUE_ENTRIES);
    expect(queue[0]?.id).toBe("capture-1");
    expect(queue.at(-1)).toEqual(next);
    expect(existing[0]?.id).toBe("capture-0");
  });

  it("returns an empty queue when max entries is zero", () => {
    expect(appendRingBuffer([{ id: "capture-1" }], { id: "capture-2" }, 0)).toEqual([]);
  });

  it("keeps queued captures when native delivery fails before a receipt", () => {
    const queue = [{ id: "capture-1" }, { id: "capture-2" }];

    expect(queueAfterDeliveryAttempt(queue, 0)).toEqual(queue);
  });

  it("removes only delivered captures after native receipts", () => {
    const queue = [{ id: "capture-1" }, { id: "capture-2" }, { id: "capture-3" }];

    expect(queueAfterDeliveryAttempt(queue, 2)).toEqual([{ id: "capture-3" }]);
    expect(queueAfterDeliveryAttempt(queue, 10)).toEqual([]);
  });
});
