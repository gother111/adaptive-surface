import { CalendarDays, Clock3, MapPin } from "lucide-react";
import { useWorkspacePresentationScroll } from "@/components/workspace/workspace-presentation-scroll";
import type { CompiledSurfacePlanV1 } from "@/surface-compiler";
import type { SurfaceInstance } from "@/workspace/types";

const MAX_SEQUENCE_ITEMS = 30;
const CALENDAR_EVENT_KEYS = new Set([
  "id",
  "title",
  "calendarName",
  "startAt",
  "endAt",
  "location",
  "notes",
]);

export interface CompiledSequenceStep {
  id: string;
  title: string;
  calendarName: string;
  startAt: string;
  endAt: string | null;
  location: string | null;
}

export interface CompiledSequenceFlowModel {
  surfaceId: string;
  title: string;
  goalLabel: string;
  reason: string;
  steps: CompiledSequenceStep[];
}

/**
 * Binds only the real, read-only Calendar-day result contract. It preserves
 * provider order after verifying that order is chronological; it never sorts,
 * fills, or otherwise invents sequence data.
 */
export function selectCompiledCalendarSequenceFlow(
  surface: SurfaceInstance,
  plan: CompiledSurfacePlanV1,
): CompiledSequenceFlowModel | null {
  if (
    surface.status === "collapsed"
    || surface.kind !== "calendar_day"
    || plan.focalObjectId !== surface.id
    || plan.representation.kind !== "sequence_flow"
  ) {
    return null;
  }

  const props = readCalendarSequenceProps(surface.props);
  if (props === null) return null;

  return {
    surfaceId: surface.id,
    title: props.title,
    goalLabel: plan.goal.label,
    reason: plan.representation.reason,
    steps: props.steps,
  };
}

export function CompiledSequenceFlow({ model }: { model: CompiledSequenceFlowModel }) {
  const headingId = `compiled-sequence-heading-${stableTextHash(model.surfaceId)}`;
  const presentationScroll = useWorkspacePresentationScroll(
    "sequence-flow:steps",
    "y",
  );

  return (
    <section
      aria-labelledby={headingId}
      className="surface-panel flex h-full min-h-[420px] flex-col overflow-hidden sm:min-h-[520px]"
      data-compiler-representation="sequence_flow"
      data-workspace-representation-renderer="compiled_sequence_flow"
    >
      <header className="border-b border-border-subtle px-5 py-4">
        <div className="flex min-w-0 items-center gap-2">
          <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <h2 id={headingId} className="truncate text-sm font-semibold text-foreground">
            {model.title}
          </h2>
        </div>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">{model.reason}</p>
      </header>

      <div
        ref={presentationScroll.ref}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        role="region"
        aria-label={`Ordered calendar sequence for ${model.goalLabel}`}
        data-presentation-scroll-id={presentationScroll.scrollKey ?? undefined}
        tabIndex={0}
        onKeyDown={presentationScroll.onKeyDown}
        onScroll={presentationScroll.onScroll}
      >
        <ol className="relative space-y-3 before:absolute before:bottom-5 before:top-5 before:w-px before:bg-border-subtle before:[inset-inline-start:1rem]">
          {model.steps.map((step, index) => (
            <li
              key={step.id}
              className="relative grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-3"
              data-semantic-id={step.id}
              data-sequence-index={index}
            >
              <span
                aria-hidden="true"
                className="relative z-10 grid size-8 place-items-center rounded-full border border-primary/30 bg-surface-1 text-xs font-semibold text-primary"
              >
                {index + 1}
              </span>
              <article className="surface-row min-w-0 p-3 text-sm">
                <h3 className="font-medium text-foreground">{step.title}</h3>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                    <time dateTime={step.startAt}>{formatCalendarDateTime(step.startAt)}</time>
                    {step.endAt ? (
                      <>
                        <span aria-hidden="true">–</span>
                        <time dateTime={step.endAt}>{formatCalendarEnd(step.startAt, step.endAt)}</time>
                      </>
                    ) : null}
                  </span>
                  <span>{step.calendarName}</span>
                </div>
                {step.location ? (
                  <p className="mt-1 inline-flex min-w-0 items-center gap-1.5 text-xs leading-5 text-muted-foreground">
                    <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                    <span className="min-w-0 break-words">{step.location}</span>
                  </p>
                ) : null}
              </article>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function readCalendarSequenceProps(
  props: Readonly<Record<string, unknown>>,
): { title: string; steps: CompiledSequenceStep[] } | null {
  if (
    !isBoundedText(props.title, 240)
    || props.status !== "available"
    || props.adapter !== "load_calendar_events"
    || !Array.isArray(props.items)
    || props.items.length === 0
    || props.items.length > MAX_SEQUENCE_ITEMS
  ) {
    return null;
  }

  const steps: CompiledSequenceStep[] = [];
  const ids = new Set<string>();
  let previousStartMs = Number.NEGATIVE_INFINITY;

  for (const value of props.items) {
    const step = readCalendarSequenceStep(value);
    if (step === null || ids.has(step.id)) return null;
    const startMs = Date.parse(step.startAt);
    if (startMs < previousStartMs) return null;
    previousStartMs = startMs;
    ids.add(step.id);
    steps.push(step);
  }

  return { title: props.title.trim(), steps };
}

function readCalendarSequenceStep(value: unknown): CompiledSequenceStep | null {
  if (!isPlainRecord(value)) return null;
  if (Reflect.ownKeys(value).some((key) => (
    typeof key !== "string" || !CALENDAR_EVENT_KEYS.has(key)
  ))) {
    return null;
  }
  if (
    !isStableId(value.id)
    || !isBoundedText(value.title, 500)
    || !isBoundedText(value.calendarName, 240)
    || !isIsoDateTime(value.startAt)
    || !isOptionalBoundedText(value.endAt, 100)
    || !isOptionalBoundedText(value.location, 500)
    || !isOptionalBoundedText(value.notes, 8_000)
  ) {
    return null;
  }

  const endAt = typeof value.endAt === "string" && value.endAt.trim()
    ? value.endAt
    : null;
  if (endAt !== null && (!isIsoDateTime(endAt) || Date.parse(endAt) < Date.parse(value.startAt))) {
    return null;
  }

  return {
    id: value.id.trim(),
    title: value.title.trim(),
    calendarName: value.calendarName.trim(),
    startAt: value.startAt,
    endAt,
    location: typeof value.location === "string" && value.location.trim()
      ? value.location.trim()
      : null,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isBoundedText(value: unknown, maximumLength: number): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= maximumLength
    && !/[\u0000-\u001F\u007F]/.test(value);
}

function isOptionalBoundedText(value: unknown, maximumLength: number): boolean {
  return value === undefined
    || value === null
    || (typeof value === "string"
      && value.length <= maximumLength
      && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value));
}

function isStableId(value: unknown): value is string {
  return isBoundedText(value, 512);
}

function isIsoDateTime(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 100
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)
    && Number.isFinite(Date.parse(value));
}

function formatCalendarDateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatCalendarEnd(startAt: string, endAt: string) {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const sameDay = start.getFullYear() === end.getFullYear()
    && start.getMonth() === end.getMonth()
    && start.getDate() === end.getDate();
  return new Intl.DateTimeFormat(undefined, sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    .format(end);
}

function stableTextHash(value: string) {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16_777_619);
  }
  return (hash >>> 0).toString(36);
}
