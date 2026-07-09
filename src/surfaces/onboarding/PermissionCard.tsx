import { m } from "motion/react";
import { Loader2 } from "lucide-react";
import { Presence } from "@/components/motion/Presence";
import { getMotionPresetVariants, useJustInTimeWillChange } from "@/components/motion/presets";
import { StaggerItem } from "@/components/motion/StaggerItem";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { METADATA_ONLY_PROMISE, type ContextPack } from "@/context-fabric/context-packs";

interface PermissionCardProps {
  pack: ContextPack;
  matchedSourceCount: number;
  grantedSourceCount: number;
  eligibleSourceCount: number;
  busy: boolean;
  onEnable: () => void;
  staggerIndex?: number;
}

export function PermissionCard({
  pack,
  matchedSourceCount,
  grantedSourceCount,
  eligibleSourceCount,
  busy,
  onEnable,
  staggerIndex,
}: PermissionCardProps) {
  const disabled = pack.availability === "disabled";
  const enabled = !disabled && matchedSourceCount > 0 && eligibleSourceCount === 0;
  const canEnable = !disabled && eligibleSourceCount > 0 && !busy;
  const status = statusForPack(pack, matchedSourceCount, enabled);
  const controlFeedbackVariants = getMotionPresetVariants("control-feedback");
  const statusWillChange = useJustInTimeWillChange("opacity");

  return (
    <StaggerItem staggerIndex={staggerIndex} layout className="m3-filled-card m3-permission-card flex flex-col justify-between p-5">
      <div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-foreground">{pack.name}</p>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">{pack.value}</p>
          </div>
          <Switch
            aria-label={`Enable ${pack.name}`}
            checked={enabled || busy}
            disabled={!canEnable}
            onCheckedChange={(checked) => {
              if (checked) {
                onEnable();
              }
            }}
          />
        </div>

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
            <Badge variant="outline">Level 1 Metadata</Badge>
          </m.div>
        </Presence>

        <p className="mt-4 text-sm leading-6 text-muted-foreground">{pack.whatIsIndexed}</p>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Only {METADATA_ONLY_PROMISE}.
        </p>
      </div>

      <div className="mt-5 space-y-3 text-sm text-muted-foreground">
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">{matchedSourceCount} detected</Badge>
          <Badge variant="outline">{grantedSourceCount} granted</Badge>
        </div>
        <p>{pack.storageNote}</p>
        <p>{pack.revokeNote}</p>
        <Presence>
          {busy ? (
            <m.div
              key="recording-metadata-grant"
              className="flex items-center gap-2 text-foreground"
              variants={controlFeedbackVariants}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <Loader2 className="size-4 animate-spin" />
              Recording metadata grant
            </m.div>
          ) : null}
        </Presence>
      </div>
    </StaggerItem>
  );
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
