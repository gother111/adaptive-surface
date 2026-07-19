import { ChartNoAxesCombined, Command, Eye, Menu, Settings, SlidersHorizontal, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ThemeControls } from "@/components/app/ThemeControls";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SurfaceConfig } from "@/types/surface";
import { useSurfaceStore } from "@/stores/useSurfaceStore";

interface FloatingSurfaceControlsProps {
  activeSurface: SurfaceConfig | null;
  judgeMode?: boolean;
  gazePanelOpen: boolean;
  onToggleGazePanel: () => void;
  onOpenDevDrawer: () => void;
}

export function FloatingSurfaceControls({
  activeSurface,
  judgeMode = false,
  gazePanelOpen,
  onToggleGazePanel,
  onOpenDevDrawer,
}: FloatingSurfaceControlsProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const setCommandOpen = useSurfaceStore((state) => state.setCommandOpen);
  const setActiveSurface = useSurfaceStore((state) => state.setActiveSurface);
  const startProjectCatchUpDemo = useSurfaceStore((state) => state.startProjectCatchUpDemo);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    function closeOnOutsidePress(event: PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuTriggerRef.current?.focus();
      }
    }

    const focusFrame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLElement>("#app-controls-popover button:not([disabled])")?.focus();
    });
    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  if (judgeMode) {
    return (
      <div className="no-drag fixed right-4 top-4 z-40 flex items-center gap-2">
        <ThemeControls />
        <div className="surface-toolbar rounded-md px-3 py-2 text-xs text-primary">
          Synthetic judge mode
        </div>
        {activeSurface ? (
          <div className="surface-toolbar hidden max-w-[320px] truncate rounded-md px-3 py-2 text-xs surface-muted-text sm:block">
            {activeSurface.title}
          </div>
        ) : null}
      </div>
    );
  }

  function runAndClose(action: () => void) {
    setMenuOpen(false);
    menuTriggerRef.current?.focus();
    action();
  }

  return (
    <div ref={menuRef} className="no-drag fixed right-4 top-4 z-40">
      <Tooltip open={tooltipOpen && !menuOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger asChild>
          <Button
            ref={menuTriggerRef}
            id="app-menu-trigger"
            variant="secondary"
            size="icon"
            className="surface-toolbar motion-control size-11 rounded-full"
            aria-label={menuOpen ? "Close app menu" : "Open app menu"}
            aria-controls="app-controls-popover"
            aria-expanded={menuOpen}
            onClick={() => {
              setTooltipOpen(false);
              setMenuOpen((open) => !open);
            }}
          >
            <Menu className="size-5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          App menu
        </TooltipContent>
      </Tooltip>

      {menuOpen ? (
        <div
          id="app-controls-popover"
          role="group"
          aria-label="App controls"
          className="surface-panel-elevated absolute right-0 top-14 w-56 sm:w-64 max-w-[calc(100vw-2rem)] overflow-hidden"
        >
          <div className="border-b border-border-subtle px-3 pt-3 pb-2">
            <p className="text-xs font-medium text-muted-foreground">Adaptive Surface</p>
            {activeSurface ? (
              <p className="mt-1 truncate text-sm font-medium text-foreground">{activeSurface.title}</p>
            ) : null}
          </div>

          <MenuItem
            icon={<Command className="size-4" />}
            label="Commands"
            onClick={() => runAndClose(() => setCommandOpen(true))}
          />
          <MenuItem
            icon={<Settings className="size-4" />}
            label="Settings"
            onClick={() => runAndClose(() => setActiveSurface("settings"))}
          />
          <MenuItem
            icon={<Sparkles className="size-4" />}
            label="Preview demo project"
            onClick={() => runAndClose(startProjectCatchUpDemo)}
          />
          <MenuItem
            icon={<ChartNoAxesCombined className="size-4" />}
            label="Visualization toolbox"
            onClick={() => runAndClose(() => setActiveSurface("visualization-toolbox"))}
          />
          <MenuItem
            icon={<Eye className="size-4" />}
            label={gazePanelOpen ? "Hide gaze controls" : "Gaze controls"}
            pressed={gazePanelOpen}
            onClick={() => runAndClose(onToggleGazePanel)}
          />
          {import.meta.env.DEV ? (
            <MenuItem
              icon={<SlidersHorizontal className="size-4" />}
              label="Developer tools"
              onClick={() => runAndClose(onOpenDevDrawer)}
            />
          ) : null}

          <div className="flex items-center justify-between gap-3 border-t border-border-subtle px-3 pt-3 pb-3">
            <span className="text-xs text-muted-foreground">Appearance</span>
            <ThemeControls />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  pressed,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className="motion-control flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-foreground hover:bg-surface-selected focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={onClick}
    >
      <span className="text-primary">{icon}</span>
      <span>{label}</span>
    </button>
  );
}
