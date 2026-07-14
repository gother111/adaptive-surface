import { create } from "zustand";
import type { InboxLaneId } from "@/email-intelligence";

interface DashboardPresentationState {
  selectedThreadId: string | null;
  expandedLanes: Record<InboxLaneId, boolean>;
  correctionThreadId: string | null;
}

interface EmailDashboardPresentationStore {
  dashboards: Record<string, DashboardPresentationState>;
  ensureDashboard: (surfaceId: string) => void;
  selectThread: (surfaceId: string, threadId: string | null) => void;
  toggleLane: (surfaceId: string, laneId: InboxLaneId) => void;
  setCorrectionThread: (surfaceId: string, threadId: string | null) => void;
}

const DEFAULT_EXPANDED: Record<InboxLaneId, boolean> = {
  attention_now: true,
  tracking: true,
  check_junk_trash: true,
  useful: true,
  low_priority: false,
  unsure: true,
};

export const useEmailDashboardPresentationStore = create<EmailDashboardPresentationStore>((set) => ({
  dashboards: {},
  ensureDashboard: (surfaceId) => set((state) => state.dashboards[surfaceId]
    ? state
    : {
        dashboards: {
          ...state.dashboards,
          [surfaceId]: createDefaultPresentation(),
        },
      }),
  selectThread: (surfaceId, threadId) => set((state) => ({
    dashboards: {
      ...state.dashboards,
      [surfaceId]: {
        ...(state.dashboards[surfaceId] ?? createDefaultPresentation()),
        selectedThreadId: threadId,
      },
    },
  })),
  toggleLane: (surfaceId, laneId) => set((state) => {
    const current = state.dashboards[surfaceId] ?? createDefaultPresentation();
    return {
      dashboards: {
        ...state.dashboards,
        [surfaceId]: {
          ...current,
          expandedLanes: {
            ...current.expandedLanes,
            [laneId]: !current.expandedLanes[laneId],
          },
        },
      },
    };
  }),
  setCorrectionThread: (surfaceId, threadId) => set((state) => ({
    dashboards: {
      ...state.dashboards,
      [surfaceId]: {
        ...(state.dashboards[surfaceId] ?? createDefaultPresentation()),
        correctionThreadId: threadId,
      },
    },
  })),
}));

function createDefaultPresentation(): DashboardPresentationState {
  return {
    selectedThreadId: null,
    expandedLanes: { ...DEFAULT_EXPANDED },
    correctionThreadId: null,
  };
}
