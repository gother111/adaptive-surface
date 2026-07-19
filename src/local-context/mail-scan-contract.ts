import type { MailboxRole, MailScanPageV1 } from "@/types/context";

export interface MailSearchScanContract {
  scanId: string;
  upperReceivedAtSeconds: number;
  discoveredInScope: number;
  coverageFingerprint: string;
}

/**
 * Verifies the native provider's echoed, read-only scan contract before any
 * Mail page is allowed to influence a surface or an authoritative total.
 */
export function validateMailSearchPageContract(
  page: MailScanPageV1,
  query: string | null,
  requestedRoles: MailboxRole[],
  previous: MailSearchScanContract | null,
  sinceReceivedAtSeconds: number | null = null,
  beforeReceivedAtSeconds: number | null = null,
): MailSearchScanContract {
  if (page.schema !== "seemless.mail_scan.v1") {
    throw new Error("mail_search_contract_mismatch: The native provider returned an unsupported Mail scan schema.");
  }
  if (page.appliedSubjectSenderKeyword !== query) {
    throw new Error(query
      ? "mail_search_contract_mismatch: The native provider did not confirm the requested subject/sender query."
      : "mail_search_contract_mismatch: The native provider did not confirm the unfiltered Mail scope.");
  }
  if (page.appliedSinceReceivedAtSeconds !== sinceReceivedAtSeconds) {
    throw new Error("mail_search_contract_mismatch: The native provider did not confirm the requested received-at start boundary.");
  }
  if (page.appliedBeforeReceivedAtSeconds !== beforeReceivedAtSeconds) {
    throw new Error("mail_search_contract_mismatch: The native provider did not confirm the requested received-at end boundary.");
  }
  if (
    sinceReceivedAtSeconds !== null
    && page.messages.some((message) => message.receivedAtSeconds < sinceReceivedAtSeconds)
  ) {
    throw new Error("mail_search_scope_mismatch: The native provider returned a message outside the requested received-at window.");
  }
  if (
    beforeReceivedAtSeconds !== null
    && page.messages.some((message) => message.receivedAtSeconds >= beforeReceivedAtSeconds)
  ) {
    throw new Error("mail_search_scope_mismatch: The native provider returned a message outside the requested received-at window.");
  }
  if (!sameMailboxRoleSet(page.requestedRoles, requestedRoles)) {
    throw new Error("mail_search_scope_mismatch: The native provider did not confirm the requested mailbox roles.");
  }
  const requestedRoleSet = new Set(requestedRoles);
  if (page.messages.some((message) => !requestedRoleSet.has(message.mailboxRole))) {
    throw new Error("mail_search_scope_mismatch: The native provider returned a message outside the requested mailbox roles.");
  }
  if (
    page.coverage.mailboxes.some((mailbox) => !requestedRoleSet.has(mailbox.mailboxRole))
    || page.coverage.accountRoles.some((coverage) => !requestedRoleSet.has(coverage.mailboxRole))
  ) {
    throw new Error("mail_search_scope_mismatch: The native provider reported coverage outside the requested mailbox roles.");
  }
  if (page.rawMailContentPersisted !== false || page.writesToMailbox !== false) {
    throw new Error("mail_search_privacy_invariant_failed: The read-only Mail scan contract was violated.");
  }
  if (typeof page.scanId !== "string" || !page.scanId.trim()) {
    throw new Error("mail_search_contract_mismatch: The native provider returned an invalid scan identity.");
  }
  if (!Number.isSafeInteger(page.upperReceivedAtSeconds)) {
    throw new Error("mail_search_contract_mismatch: The native provider returned an invalid search snapshot boundary.");
  }
  if (
    !page.sourceSnapshot
    || !Number.isSafeInteger(page.sourceSnapshot.observedAtSeconds)
    || page.sourceSnapshot.observedAtSeconds <= 0
    || !optionalPositiveSafeInteger(page.sourceSnapshot.storeUpdatedAtSeconds)
    || !optionalPositiveSafeInteger(page.sourceSnapshot.newestMessageReceivedAtSeconds)
  ) {
    throw new Error("mail_search_contract_mismatch: The native provider returned invalid Mail source freshness evidence.");
  }
  if (!Number.isSafeInteger(page.coverage?.discoveredInScope) || page.coverage.discoveredInScope < 0) {
    throw new Error("mail_search_contract_mismatch: The native provider returned invalid search coverage.");
  }
  if (page.coverage.returnedThisPage !== page.messages.length) {
    throw new Error("mail_search_contract_mismatch: The native provider returned inconsistent page coverage.");
  }
  if (page.complete !== (page.nextCursor === null)) {
    throw new Error("mail_search_contract_mismatch: The native provider returned inconsistent pagination state.");
  }
  if (
    page.nextCursor
    && page.nextCursor.upperReceivedAtSeconds !== page.upperReceivedAtSeconds
  ) {
    throw new Error("mail_search_contract_mismatch: The native provider returned a cursor outside the confirmed snapshot.");
  }

  const current: MailSearchScanContract = {
    scanId: page.scanId,
    upperReceivedAtSeconds: page.upperReceivedAtSeconds,
    discoveredInScope: page.coverage.discoveredInScope,
    coverageFingerprint: coverageFingerprint(page),
  };
  if (!previous) return current;
  if (current.scanId !== previous.scanId) {
    throw new Error("mail_search_pagination_drift: The Mail scan identity changed between pages.");
  }
  if (current.upperReceivedAtSeconds !== previous.upperReceivedAtSeconds) {
    throw new Error("mail_search_pagination_drift: The Mail snapshot boundary changed between pages.");
  }
  if (current.discoveredInScope !== previous.discoveredInScope) {
    throw new Error("mail_search_pagination_drift: The Mail result coverage changed between pages.");
  }
  if (current.coverageFingerprint !== previous.coverageFingerprint) {
    throw new Error("mail_search_pagination_drift: The Mail mailbox coverage snapshot changed between pages.");
  }
  return current;
}

function coverageFingerprint(page: MailScanPageV1) {
  const mailboxes = [...page.coverage.mailboxes]
    .map((item) => ({
      mailboxId: item.mailboxId,
      accountId: item.accountId,
      accountIdentityStatus: item.accountIdentityStatus,
      mailboxRole: item.mailboxRole,
      discoveredInScope: item.discoveredInScope,
    }))
    .sort((left, right) => `${left.accountId}:${left.mailboxRole}:${left.mailboxId}`
      .localeCompare(`${right.accountId}:${right.mailboxRole}:${right.mailboxId}`));
  const accountRoles = [...page.coverage.accountRoles]
    .map((item) => ({
      accountId: item.accountId,
      accountIdentityStatus: item.accountIdentityStatus,
      mailboxRole: item.mailboxRole,
      status: item.status,
      mailboxIds: [...item.mailboxIds].sort(),
      discoveredInScope: item.discoveredInScope,
    }))
    .sort((left, right) => `${left.accountId}:${left.mailboxRole}`
      .localeCompare(`${right.accountId}:${right.mailboxRole}`));
  return JSON.stringify({ mailboxes, accountRoles, schemaCapabilities: page.schemaCapabilities });
}

function sameMailboxRoleSet(actual: readonly MailboxRole[], expected: readonly MailboxRole[]) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  const actualSet = new Set(actual);
  return actualSet.size === expected.length && expected.every((role) => actualSet.has(role));
}

function optionalPositiveSafeInteger(value: number | null) {
  return value === null || (Number.isSafeInteger(value) && value > 0);
}
