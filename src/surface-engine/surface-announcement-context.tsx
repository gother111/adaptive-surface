import { createContext, useContext, type ReactNode } from "react";

const SurfaceAnnouncementsEnabledContext = createContext(true);

export function SurfaceAnnouncementBoundary({
  children,
  enabled,
}: {
  children: ReactNode;
  enabled: boolean;
}) {
  const parentAnnouncementsEnabled = useContext(SurfaceAnnouncementsEnabledContext);
  return (
    <SurfaceAnnouncementsEnabledContext.Provider
      value={parentAnnouncementsEnabled && enabled}
    >
      {children}
    </SurfaceAnnouncementsEnabledContext.Provider>
  );
}

export function useSurfaceAnnouncementsEnabled() {
  return useContext(SurfaceAnnouncementsEnabledContext);
}
