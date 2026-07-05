import { Loader2 } from "lucide-react";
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
}

export function PermissionCard({
  pack,
  matchedSourceCount,
  grantedSourceCount,
  eligibleSourceCount,
  busy,
  onEnable,
}: PermissionCardProps) {
  const disabled = pack.availability === "disabled";
  const enabled = !disabled && matchedSourceCount > 0 && eligibleSourceCount === 0;
  const canEnable = !disabled && eligibleSourceCount > 0 && !busy;
  const status = statusForPack(pack, matchedSourceCount, enabled);

  return (
    <article className="surface-subpanel flex min-h-[260px] flex-col justify-between p-4">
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

        <div className="mt-4 flex flex-wrap gap-2">
          <Badge variant={enabled ? "secondary" : "outline"}>{status}</Badge>
          <Badge variant="outline">Level 1 Metadata</Badge>
        </div>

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
        {busy ? (
          <div className="flex items-center gap-2 text-foreground">
            <Loader2 className="size-4 animate-spin" />
            Recording metadata grant
          </div>
        ) : null}
      </div>
    </article>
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
