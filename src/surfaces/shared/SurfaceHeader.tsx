import { Activity, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { StreamStatus } from "@/types/surface";

interface SurfaceHeaderProps {
  title: string;
  subtitle: string;
  status?: StreamStatus;
}

const statusLabel: Record<StreamStatus, string> = {
  idle: "Idle",
  thinking: "Thinking",
  streaming: "Streaming",
  complete: "Complete",
  error: "Error",
};

export function SurfaceHeader({ title, subtitle, status = "idle" }: SurfaceHeaderProps) {
  const showVisualStatus = status === "thinking" || status === "streaming" || status === "error";

  return (
    <div className="flex items-start justify-between gap-6">
      <div className="min-w-0">
        <h3 className="text-xl font-semibold tracking-normal text-foreground">{title}</h3>
        {subtitle ? <p className="mt-1 line-clamp-2 max-w-2xl text-sm leading-6 text-muted-foreground">{subtitle}</p> : null}
      </div>
      {showVisualStatus ? (
        <Badge variant={status === "error" ? "destructive" : "secondary"} className="gap-2">
          {status === "thinking" || status === "streaming" ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Activity className="size-3" />
          )}
          {statusLabel[status]}
        </Badge>
      ) : (
        <span className="sr-only">Status: {statusLabel[status]}</span>
      )}
    </div>
  );
}
