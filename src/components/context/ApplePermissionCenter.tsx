import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ContactRound,
  ExternalLink,
  Images,
  ListTodo,
  Mail,
  NotebookPen,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  loadApplePermissionSnapshot,
  openMacosPrivacySettings,
  requestApplePermission,
} from "@/lib/context-api";
import type {
  ApplePermissionItem,
  ApplePermissionItemId,
  ApplePermissionSnapshot,
  MacosPrivacyTarget,
  RequestableApplePermission,
} from "@/types/context";

type LoadState = "idle" | "loading" | "success" | "error";

const ICONS: Record<ApplePermissionItemId, LucideIcon> = {
  calendar: CalendarDays,
  reminders: ListTodo,
  contacts: ContactRound,
  photos: Images,
  mail: Mail,
  notes: NotebookPen,
};

const SETTINGS_TARGETS: Record<ApplePermissionItemId, MacosPrivacyTarget> = {
  calendar: "calendar",
  reminders: "reminders",
  contacts: "contacts",
  photos: "photos",
  mail: "full-disk-access",
  notes: "automation",
};

const REQUESTABLE_IDS = new Set<ApplePermissionItemId>([
  "calendar",
  "reminders",
  "contacts",
  "photos",
]);

export function ApplePermissionCenter({ desktopRuntime }: { desktopRuntime: boolean }) {
  const [snapshot, setSnapshot] = useState<ApplePermissionSnapshot | null>(null);
  const [state, setState] = useState<LoadState>("idle");
  const [activeRequest, setActiveRequest] = useState<ApplePermissionItemId | null>(null);
  const [activeSettingsTarget, setActiveSettingsTarget] = useState<MacosPrivacyTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const readyCount = useMemo(
    () => snapshot?.items.filter((item) => item.authorized).length ?? 0,
    [snapshot],
  );

  useEffect(() => {
    if (desktopRuntime) {
      void refreshSnapshot();
    }
    // The runtime flag is stable for the lifetime of this surface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktopRuntime]);

  async function refreshSnapshot(options: { retainError?: boolean } = {}) {
    if (!desktopRuntime) {
      setState("idle");
      return;
    }
    setState("loading");
    if (!options.retainError) {
      setError(null);
    }
    setNotice(null);
    try {
      setSnapshot(await loadApplePermissionSnapshot());
      setState("success");
    } catch {
      setState("error");
      setError("Apple permission status could not be checked. Try Refresh again in the desktop app.");
    }
  }

  async function requestOrTest(item: ApplePermissionItem) {
    if (!REQUESTABLE_IDS.has(item.id)) {
      return;
    }
    setActiveRequest(item.id);
    setError(null);
    setNotice(null);
    try {
      await requestApplePermission(item.id as RequestableApplePermission);
      await refreshSnapshot();
      setNotice(`${item.label} access was checked. The status below is current.`);
    } catch {
      setError(`${item.label} access did not change. Open its macOS privacy settings and try again.`);
      await refreshSnapshot({ retainError: true });
    } finally {
      setActiveRequest(null);
    }
  }

  async function openSettings(item: ApplePermissionItem) {
    const target = SETTINGS_TARGETS[item.id];
    setActiveSettingsTarget(target);
    setError(null);
    setNotice(null);
    try {
      await openMacosPrivacySettings(target);
      setNotice(`System Settings opened for ${settingsLabel(item.id)}. Return here and press Refresh after making a change.`);
    } catch {
      setError("System Settings could not be opened. Open Privacy & Security manually and try again.");
    } finally {
      setActiveSettingsTarget(null);
    }
  }

  if (!desktopRuntime) {
    return (
      <div className="mt-4 surface-subpanel border-dashed p-4 text-sm leading-6 text-muted-foreground">
        Live Apple permission checks are available in the installed macOS app.
      </div>
    );
  }

  return (
    <div className="mt-5 surface-subpanel p-4" id="apple-permission-center">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-5 text-primary" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold">Apple permission center</p>
            <p className="mt-1 max-w-2xl text-sm leading-5 text-muted-foreground">
              These are live checks from this app process. Refresh only reads status; it never prompts or opens another app.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {snapshot ? <Badge variant="outline">{readyCount} ready</Badge> : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refreshSnapshot()}
            disabled={state === "loading" || activeRequest !== null}
          >
            <RefreshCw className={state === "loading" ? "animate-spin" : undefined} />
            Refresh
          </Button>
        </div>
      </div>

      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        Permission prompts can follow a matching Request/Test button or an explicit source command. System Settings opens only from its matching button. Reads stay local; write actions remain separately approval-gated.
      </p>

      {snapshot ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {snapshot.items.map((item) => (
            <PermissionRow
              key={item.id}
              item={item}
              requestPending={activeRequest === item.id}
              settingsPending={activeSettingsTarget === SETTINGS_TARGETS[item.id]}
              onRequest={() => void requestOrTest(item)}
              onOpenSettings={() => void openSettings(item)}
            />
          ))}
        </div>
      ) : state === "loading" ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-2" aria-label="Checking Apple permissions">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-28 animate-pulse rounded-xl bg-muted/45" />
          ))}
        </div>
      ) : null}

      {snapshot ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Checked {formatCheckedAt(snapshot.checkedAt)} for {snapshot.appBundleIdentifier}.
        </p>
      ) : null}
      {notice ? <p className="mt-3 text-sm text-foreground" role="status">{notice}</p> : null}
      {error ? <p className="mt-3 text-sm text-destructive" role="alert">{error}</p> : null}
    </div>
  );
}

function PermissionRow({
  item,
  requestPending,
  settingsPending,
  onRequest,
  onOpenSettings,
}: {
  item: ApplePermissionItem;
  requestPending: boolean;
  settingsPending: boolean;
  onRequest: () => void;
  onOpenSettings: () => void;
}) {
  const Icon = ICONS[item.id];
  const canRequest = REQUESTABLE_IDS.has(item.id) && item.requestable;
  const needsSettings = !canRequest || item.status !== "ready";

  return (
    <article className="surface-row p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-medium">{item.label}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.detail}</p>
          </div>
        </div>
        <Badge variant={badgeVariant(item.status)}>{statusLabel(item.status)}</Badge>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-7">
        {canRequest ? (
          <Button type="button" size="sm" onClick={onRequest} disabled={requestPending || settingsPending}>
            {requestPending
              ? "Checking…"
              : item.status === "not-determined"
                ? "Request access"
                : "Test access"}
          </Button>
        ) : null}
        {needsSettings || item.id === "mail" || item.id === "notes" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenSettings}
            disabled={requestPending || settingsPending}
          >
            <ExternalLink />
            {settingsPending ? "Opening…" : settingsButtonLabel(item)}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

function statusLabel(status: ApplePermissionItem["status"]) {
  switch (status) {
    case "ready":
      return "Ready";
    case "not-determined":
      return "Not requested";
    case "denied":
      return "Denied";
    case "restricted":
      return "Restricted";
    case "write-only":
      return "Write only";
    case "needs-full-disk-access":
      return "Needs Full Disk Access";
    case "limited":
      return "Limited";
    case "unavailable":
      return "Unavailable";
  }
}

function badgeVariant(status: ApplePermissionItem["status"]) {
  if (status === "ready") {
    return "secondary" as const;
  }
  if (status === "denied" || status === "restricted" || status === "needs-full-disk-access") {
    return "destructive" as const;
  }
  return "outline" as const;
}

function settingsButtonLabel(item: ApplePermissionItem) {
  if (item.id === "mail") {
    return item.authorized ? "Review Full Disk Access" : "Open Full Disk Access";
  }
  if (item.id === "notes") {
    return "Open Automation settings";
  }
  return `Open ${item.label} settings`;
}

function settingsLabel(id: ApplePermissionItemId) {
  if (id === "mail") {
    return "Full Disk Access";
  }
  if (id === "notes") {
    return "Automation";
  }
  return ICON_LABELS[id];
}

const ICON_LABELS: Record<ApplePermissionItemId, string> = {
  calendar: "Calendar",
  reminders: "Reminders",
  contacts: "Contacts",
  photos: "Photos",
  mail: "Full Disk Access",
  notes: "Automation",
};

function formatCheckedAt(checkedAt: number) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(checkedAt));
}
