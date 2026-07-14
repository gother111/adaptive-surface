import { Command } from "cmdk";
import { Search } from "lucide-react";
import * as m from "motion/react-m";
import { useReducedMotion } from "motion/react";
import { Presence } from "@/components/motion/Presence";
import { surfaceMetas } from "@/lib/surface-fixtures";
import { cn } from "@/lib/utils";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

export function CommandPalette() {
  const open = useSurfaceStore((state) => state.commandOpen);
  const setOpen = useSurfaceStore((state) => state.setCommandOpen);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const reducedMotion = useReducedMotion() === true;
  const standardEase: [number, number, number, number] = [0.2, 0, 0, 1];
  const emphasizedEase: [number, number, number, number] = [0.32, 0.72, 0, 1];

  const panelInitial = reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 };
  const panelAnimate = reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 };
  const panelExit = reducedMotion
    ? { opacity: 0, transition: { duration: 0.12, ease: standardEase } }
    : { opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.13, ease: emphasizedEase } };

  return (
    <Presence>
      {open ? (
        <m.div
          key="command-palette"
          className="fixed inset-0 z-50 grid place-items-start bg-scrim px-4 pt-[14vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.12 : 0.17, ease: standardEase }}
          onMouseDown={() => setOpen(false)}
        >
          <m.div
            className="mx-auto w-full max-w-2xl"
            initial={panelInitial}
            animate={panelAnimate}
            exit={panelExit}
            transition={{
              duration: reducedMotion ? 0.12 : 0.18,
              ease: emphasizedEase,
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <Command className="surface-panel-elevated w-full overflow-hidden">
              <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-3">
                <Search className="size-4 text-muted-foreground" />
                <Command.Input
                  autoFocus
                  placeholder="Switch surface or prepare an action..."
                  className="h-10 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
              <Command.List className="max-h-[420px] overflow-y-auto p-2">
                <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
                  No matching surface.
                </Command.Empty>
                <Command.Group heading="Surfaces" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
                  {surfaceMetas.map((surface) => {
                    const Icon = surface.icon;

                    return (
                      <Command.Item
                        key={surface.id}
                        value={`${surface.title} ${surface.description}`}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-md px-3 py-3 text-sm outline-none",
                          "data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground",
                        )}
                        onSelect={() => setActiveSurface(surface.id)}
                      >
                        {Icon ? <Icon className="size-4" /> : null}
                        <span className="flex-1">{surface.title}</span>
                        <span className="text-xs text-muted-foreground">{surface.kind}</span>
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              </Command.List>
            </Command>
          </m.div>
        </m.div>
      ) : null}
    </Presence>
  );
}
