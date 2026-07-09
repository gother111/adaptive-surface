import { createContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { perceptionRuntime } from "@/perception/PerceptionRuntime";
import type { PerceptionSnapshot } from "@/perception/types";

interface PerceptionContextValue extends PerceptionSnapshot {
  setHandGesturesEnabled: (enabled: boolean) => Promise<void>;
  startHandTracking: () => Promise<void>;
  stopHandTracking: () => Promise<void>;
  cancelPerceptionIntent: () => void;
}

export const PerceptionContext = createContext<PerceptionContextValue | null>(null);

export function PerceptionProviderRoot({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<PerceptionSnapshot>(() => perceptionRuntime.getSnapshot());

  useEffect(() => {
    const unsubscribe = perceptionRuntime.subscribe(setSnapshot);
    return () => {
      unsubscribe();
    };
  }, []);

  const value = useMemo<PerceptionContextValue>(() => ({
    ...snapshot,
    setHandGesturesEnabled: (enabled) => perceptionRuntime.setHandGesturesEnabled(enabled),
    startHandTracking: () => perceptionRuntime.startHandTracking(),
    stopHandTracking: () => perceptionRuntime.stopHandTracking(),
    cancelPerceptionIntent: () => perceptionRuntime.cancel("timeout"),
  }), [snapshot]);

  return (
    <PerceptionContext.Provider value={value}>
      {children}
      <PerceptionIntentReceipt />
    </PerceptionContext.Provider>
  );
}

function PerceptionIntentReceipt() {
  const [snapshot, setSnapshot] = useState<PerceptionSnapshot>(() => perceptionRuntime.getSnapshot());

  useEffect(() => {
    const unsubscribe = perceptionRuntime.subscribe(setSnapshot);
    return () => {
      unsubscribe();
    };
  }, []);

  const intent = snapshot.lastIntent;
  if (!intent || intent.kind === "drag-target") return null;

  // Cancellations (e.g. perception timeouts) are system noise, not user
  // feedback — suppressed per M3 WP-D2 toast hygiene (gap G3, launch part).
  if (intent.kind !== "confirm-target" && intent.kind !== "navigate") return null;

  const label = intent.kind === "confirm-target"
    ? `Confirmed: ${intent.target.metadata?.label ?? intent.target.id}`
    : `Navigate ${intent.direction}`;

  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 rounded-md border border-border bg-popover/90 px-3 py-2 text-xs text-popover-foreground shadow-xl backdrop-blur-xl">
      {label}
    </div>
  );
}
