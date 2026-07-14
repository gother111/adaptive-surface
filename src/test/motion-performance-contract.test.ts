import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../", import.meta.url));
const source = (path: string) => readFileSync(resolve(root, path), "utf8");

describe("60 fps motion performance contract", () => {
  it("keeps workspace rail transitions off layout-driving CSS properties", () => {
    const styles = source("src/styles.css");
    const workspaceBlock = styles.slice(
      styles.indexOf(".adaptive-workspace-grid"),
      styles.indexOf(".glass-panel"),
    );

    expect(workspaceBlock).not.toMatch(/transition:\s*[^;}]*grid-template-/s);
    expect(workspaceBlock).not.toMatch(/transition:\s*[^;}]*max-height/s);
    expect(workspaceBlock).toContain("contain: layout paint");
  });

  it("uses FLIP layout projection instead of transitioning spatial left, top, width, and height", () => {
    const runtime = source("src/surface-engine/surface-runtime.tsx");

    expect(runtime).toContain('data-motion-path={layoutAnimationsEnabled ? "flip" : "instant"}');
    expect(runtime).toContain("layout={layoutAnimationsEnabled}");
    expect(runtime).toContain('createMotionTransition("shared-object-move")');
    expect(runtime).not.toContain("transition-[left,top,width,height");
  });

  it("keeps the voice morph non-bouncy and exposes a live frame-budget readout", () => {
    const microphone = source("src/components/voice/FloatingMicButton.tsx");
    const debugHud = source("src/components/debug/DebugHUD.tsx");

    expect(microphone).toContain('createMotionTransition("local-expand")');
    expect(microphone).not.toContain('type: "spring"');
    expect(microphone).not.toContain("bounce:");
    expect(debugHud).toContain("useFrameBudgetMonitor(open)");
    expect(debugHud).toContain("TARGET_FRAME_RATE} fps target");
  });

  it("keeps the heavy canvas and full Motion feature bundle off the initial render path", () => {
    const renderer = source("src/surfaces/SurfaceRenderer.tsx");
    const canvas = source("src/surfaces/canvas/CanvasSurface.tsx");
    const styles = source("src/styles.css");
    const motionProvider = source("src/components/motion/MotionProvider.tsx");

    expect(renderer).toContain('lazy(() => import("@/surfaces/canvas/CanvasSurface")');
    expect(canvas).toContain('import "tldraw/tldraw.css"');
    expect(styles).not.toContain('@import "tldraw/tldraw.css"');
    expect(motionProvider).toContain('import("@/components/motion/dom-max-features")');
  });

  it("does not blur animated full-screen overlays", () => {
    const commandPalette = source("src/components/command/CommandPalette.tsx");
    const devDrawer = source("src/components/app/DevDrawer.tsx");

    expect(commandPalette).not.toContain("backdrop-blur");
    expect(devDrawer).not.toContain("backdrop-blur");
  });
});
