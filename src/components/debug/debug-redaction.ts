type UnknownRecord = Record<string, unknown>;

/**
 * Keeps Debug HUD structure useful without serializing Apple Mail subjects,
 * senders, body excerpts, evidence, or action-source text into the DOM.
 */
export function redactAppleMailDebugValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAppleMailDebugValue);
  if (!isRecord(value)) return value;
  if (value.kind === "email_dashboard" && isRecord(value.props)) {
    return {
      ...Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => key !== "props")
          .map(([key, item]) => [key, redactAppleMailDebugValue(item)]),
      ),
      props: summarizeEmailDashboardProps(value.props),
    };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, redactAppleMailDebugValue(item)]),
  );
}

function summarizeEmailDashboardProps(props: UnknownRecord) {
  const scope = isRecord(props.scope) ? props.scope : {};
  const coverage = isRecord(props.coverage) ? props.coverage : {};
  const presentation = isRecord(props.presentation) ? props.presentation : {};
  const commandCenter = isRecord(presentation.commandCenter) ? presentation.commandCenter : {};
  const synthesis = isRecord(commandCenter.synthesis) ? commandCenter.synthesis : {};
  return {
    schema: props.schema,
    dashboardId: props.dashboardId,
    revision: props.revision,
    generatedAtMs: props.generatedAtMs,
    status: props.status,
    scope: {
      accountScope: scope.accountScope,
      accountCount: Array.isArray(scope.accountIds) ? scope.accountIds.length : 0,
      mailboxRoles: scope.mailboxRoles,
      since: scope.since,
      until: scope.until,
      untilExclusive: scope.untilExclusive,
      localDate: scope.localDate,
      timeZone: scope.timeZone,
    },
    coverage: {
      discovered: coverage.discovered,
      analyzed: coverage.analyzed,
      unavailable: coverage.unavailable,
      explicitlyExcluded: coverage.explicitlyExcluded,
      failed: coverage.failed,
      mailboxCount: Array.isArray(coverage.mailboxes) ? coverage.mailboxes.length : 0,
      accountRoleCount: Array.isArray(coverage.accountRoles) ? coverage.accountRoles.length : 0,
      errorCodes: Array.isArray(coverage.errors)
        ? coverage.errors
          .filter(isRecord)
          .map((error) => error.code)
        : [],
    },
    presentation: {
      mode: presentation.mode,
      synthesisStatus: synthesis.status,
      categoryCount: Array.isArray(commandCenter.categories) ? commandCenter.categories.length : 0,
      actionGroupCount: Array.isArray(commandCenter.actionGroups) ? commandCenter.actionGroups.length : 0,
      duplicateGroupCount: Array.isArray(commandCenter.duplicateGroups) ? commandCenter.duplicateGroups.length : 0,
    },
    threadCount: Array.isArray(props.threads) ? props.threads.length : 0,
    evidenceCount: Array.isArray(props.evidence) ? props.evidence.length : 0,
    provenance: props.provenance,
    privateAppleMailContent: "redacted",
  };
}

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
