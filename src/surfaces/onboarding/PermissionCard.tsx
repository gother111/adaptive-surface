import * as m from "motion/react-m";
import { Loader2 } from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { StaggerItem } from "@/components/motion/StaggerItem";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ContextPack } from "@/context-fabric/context-packs";
import { PermissionLevel } from "@/context-fabric/types";

interface PermissionCardProps {
  pack: ContextPack;
  matchedSourceCount: number;
  grantedSourceCount: number;
  eligibleSourceCount: number;
  requiredPermissionLevel: PermissionLevel;
  busy: boolean;
  onEnable: () => void;
  staggerIndex?: number;
}

export function PermissionCard({
  pack,
  matchedSourceCount,
  grantedSourceCount,
  eligibleSourceCount,
  requiredPermissionLevel,
  busy,
  onEnable,
  staggerIndex,
}: PermissionCardProps) {
  const disabled = pack.availability === "disabled";
  const enabled = !disabled && matchedSourceCount > 0 && eligibleSourceCount === 0;
  const canEnable = !disabled && eligibleSourceCount > 0 && !busy;
  const status = statusForPack(pack, matchedSourceCount, enabled);
  const actionLabel = actionLabelForPack(pack, matchedSourceCount, enabled, busy);
  const controlFeedbackVariants = getMotionPresetVariants("control-feedback");
  const statusWillChange = useJustInTimeWillChange("opacity");

  return (
    <StaggerItem staggerIndex={staggerIndex} layout className="m3-filled-card m3-permission-card flex flex-col justify-between p-5">
      <div>
        <p className="text-sm font-semibold text-foreground">{pack.name}</p>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">{pack.value}</p>

        <Presence mode="wait">
          <m.div
            key={`${status}-${enabled ? "enabled" : "pending"}-${busy ? "busy" : "idle"}`}
            className="mt-4 flex flex-wrap gap-2"
            variants={controlFeedbackVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={{ willChange: statusWillChange.willChange }}
            onAnimationStart={statusWillChange.onAnimationStart}
            onAnimationComplete={statusWillChange.onAnimationComplete}
          >
            <Badge variant={enabled ? "secondary" : "outline"}>{status}</Badge>
            <Badge variant="outline">{permissionLevelBadge(requiredPermissionLevel)}</Badge>
          </m.div>
        </Presence>

        <div className="mt-4 flex flex-wrap gap-2">
          <Badge variant="outline">{matchedSourceCount} detected</Badge>
          <Badge variant="outline">{grantedSourceCount} granted</Badge>
        </div>

        <details className="surface-row mt-4 p-4 text-sm text-muted-foreground">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">Access, storage, and removal</summary>
          <div className="mt-3 space-y-3 leading-6">
            <p>
              <span className="font-medium text-foreground">Access:</span> {pack.whatIsIndexed}
            </p>
            <p>
              <span className="font-medium text-foreground">Storage:</span> {pack.storageNote}
            </p>
            <p>
              <span className="font-medium text-foreground">Remove access:</span> {pack.revokeNote}
            </p>
          </div>
        </details>
      </div>

      <div className="mt-5 space-y-3 text-sm text-muted-foreground">
        <Presence>
          {busy ? (
            <m.div
              key="recording-metadata-grant"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="flex items-center gap-2 text-foreground"
              variants={controlFeedbackVariants}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              Connecting
            </m.div>
          ) : null}
        </Presence>
        <Button
          type="button"
          className="min-h-11 w-full sm:w-auto"
          aria-label={canEnable ? actionLabel : `${actionLabel}: ${pack.name}`}
          disabled={!canEnable}
          onClick={onEnable}
        >
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {actionLabel}
        </Button>
      </div>
    </StaggerItem>
  );
}

function permissionLevelBadge(level: PermissionLevel) {
  switch (level) {
    case PermissionLevel.Detected:
      return "Level 0 Detected";
    case PermissionLevel.Metadata:
      return "Level 1 Metadata";
    case PermissionLevel.Preview:
      return "Level 2 Preview";
    case PermissionLevel.Content:
      return "Level 3 Content";
    case PermissionLevel.LiveContext:
      return "Level 4 Live context";
    case PermissionLevel.Action:
      return "Level 5 Action";
  }
}

function actionLabelForPack(
  pack: ContextPack,
  matchedSourceCount: number,
  enabled: boolean,
  busy: boolean,
) {
  if (busy) {
    return "Enabling...";
  }

  if (enabled) {
    return pack.availability === "intent-only" ? "Intent recorded" : "Enabled";
  }

  if (pack.availability === "disabled") {
    return "Unavailable";
  }

  if (matchedSourceCount === 0) {
    return "Find sources first";
  }

  return `Enable ${pack.name}`;
}

function statusForPack(pack: ContextPack, matchedSourceCount: number, enabled: boolean) {
  if (pack.availability === "disabled") {
    return pack.statusLabel;
  }

  if (matchedSourceCount === 0) {
    return "No sources detected";
  }

  if (enabled) {
    return pack.availability === "intent-only" ? "Intent recorded" : "Enabled";
  }

  return pack.statusLabel;
}
