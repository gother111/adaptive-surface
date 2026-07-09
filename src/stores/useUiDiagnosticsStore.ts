import { create } from "zustand";

export interface UiErrorDiagnostic {
  id: string;
  area: string;
  detail: string;
  createdAt: number;
}

interface UiDiagnosticsState {
  errors: UiErrorDiagnostic[];
  recordError: (area: string, detail: string) => void;
  clearErrors: () => void;
}

export const useUiDiagnosticsStore = create<UiDiagnosticsState>((set) => ({
  errors: [],
  recordError: (area, detail) =>
    set((state) => ({
      errors: [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          area,
          detail,
          createdAt: Date.now(),
        },
        ...state.errors,
      ].slice(0, 20),
    })),
  clearErrors: () => set({ errors: [] }),
}));
