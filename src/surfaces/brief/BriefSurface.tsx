import { CheckCircle2, CircleAlert, RadioTower } from "lucide-react";
import { StaggerGroup } from "@/components/motion/StaggerGroup";
import { StaggerItem } from "@/components/motion/StaggerItem";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SurfaceHeader } from "@/surfaces/shared/SurfaceHeader";
import type { BriefBlock, SurfaceConfig } from "@/types/surface";

interface BriefSurfaceProps {
  config: SurfaceConfig;
}

const statusIcon = {
  fresh: CheckCircle2,
  watching: RadioTower,
  blocked: CircleAlert,
};

export function BriefSurface({ config }: BriefSurfaceProps) {
  const blocks = config.briefBlocks ?? [];

  return (
    <ScrollArea className="h-[calc(100vh-13rem)]">
      <div className="mx-auto flex max-w-5xl flex-col gap-8 px-8 pb-8 pt-8">
        <SurfaceHeader title={config.title} subtitle={config.subtitle} status={config.streamStatus} />

        <StaggerGroup className="grid gap-4 lg:grid-cols-3">
          {blocks.map((block) => (
            <BriefCard key={block.id} block={block} />
          ))}
        </StaggerGroup>

        <section className="m3-legacy-hero p-6">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className="size-2 rounded-full bg-primary" />
            Live activity
          </div>
          <div className="mt-5 space-y-3">
            {[0, 1, 2].map((index) => (
              <div key={index} className="m3-shimmer h-3 rounded-full">
                <div
                  className="h-full rounded-sm bg-primary/60"
                  style={{ width: `${72 - index * 18}%` }}
                />
              </div>
            ))}
          </div>
          <p className="mt-5 text-sm leading-6 text-muted-foreground">
            Adaptive Surface is keeping this brief in view while new context is collected.
            Updates appear here only after they are tied to the current work surface.
          </p>
        </section>
      </div>
    </ScrollArea>
  );
}

function BriefCard({ block, staggerIndex }: { block: BriefBlock; staggerIndex?: number }) {
  const Icon = statusIcon[block.status ?? "fresh"];

  return (
    <StaggerItem staggerIndex={staggerIndex} layout className="m3-filled-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">{block.title}</h4>
        <Icon className="size-4 text-primary" />
      </div>
      <p className="mt-4 text-sm leading-6 text-muted-foreground">{block.body}</p>
    </StaggerItem>
  );
}
