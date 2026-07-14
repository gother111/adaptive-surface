import { describe, expect, it } from "vitest";
import { createLatestRequestGuard } from "@/lib/latest-request-guard";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("latest request guard", () => {
  it("ignores an older completion after a newer request starts", async () => {
    const guard = createLatestRequestGuard();
    const first = deferred<string>();
    const second = deferred<string>();
    const applied: string[] = [];

    async function run(promise: Promise<string>) {
      const token = guard.begin();
      const value = await promise;
      if (guard.isCurrent(token)) {
        applied.push(value);
      }
    }

    const firstRun = run(first.promise);
    const secondRun = run(second.promise);
    second.resolve("new paths");
    await secondRun;
    first.resolve("old paths");
    await firstRun;

    expect(applied).toEqual(["new paths"]);
  });

  it("ignores a completion after configuration is cleared", async () => {
    const guard = createLatestRequestGuard();
    const request = deferred<string>();
    const applied: string[] = [];
    const token = guard.begin();
    const run = request.promise.then((value) => {
      if (guard.isCurrent(token)) {
        applied.push(value);
      }
    });

    guard.invalidate();
    request.resolve("cleared path result");
    await run;

    expect(applied).toEqual([]);
  });
});
