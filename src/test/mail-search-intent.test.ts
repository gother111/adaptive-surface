import { describe, expect, it } from "vitest";
import {
  ALL_MAIL_SEARCH_ROLES,
  extractMailSearchIntent,
} from "@/local-context/mail-search-intent";

describe("Mail search intent extraction", () => {
  it.each([
    ["is there anything about Samas in my mails?", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["Do I have any emails about Samas?", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["Search my emails for Samas", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["Find Samas in my mail", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["What emails mention Samas?", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["Anything from Samas in my inbox?", "Samas", ["inbox"]],
    ["Show recent emails about Samas", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["Look for Samas across my emails", "Samas", ALL_MAIL_SEARCH_ROLES],
    ["Search mail for \"Samas renovation\"", "Samas renovation", ALL_MAIL_SEARCH_ROLES],
    ["Search my emails for Slack", "Slack", ALL_MAIL_SEARCH_ROLES],
    ["is there anything about Microsoft Teams in my mails?", "Microsoft Teams", ALL_MAIL_SEARCH_ROLES],
    ["Search my emails for Inbox Zero", "Inbox Zero", ALL_MAIL_SEARCH_ROLES],
    ["Find Inbox Zero in my inbox", "Inbox Zero", ["inbox"]],
    ["Search junk mail for Samas", "Samas", ["junk"]],
    ["Check my spam folder for Samas", "Samas", ["junk"]],
    ["Find Samas in my trash mailbox", "Samas", ["trash"]],
    ["Look for Samas in my archive folder", "Samas", ["archive"]],
    ["Search sent mail for Samas", "Samas", ["sent"]],
  ])("extracts a bounded query and mailbox scope from %s", (utterance, query, mailboxRoles) => {
    expect(extractMailSearchIntent(utterance)).toEqual({
      query,
      mailboxRoles,
      reasonCode: "mail_subject_sender_query",
    });
  });

  it.each([
    "Show recent emails",
    "Draft an email to Samas",
    "Make the message about Samas",
    "Change the email to be about Samas",
    "Keep the message about Samas",
    "Use a warmer tone in the email about Samas",
    "What should I write in the email about Samas?",
    "Also check recent emails about it",
    "Find Samas and forward the email",
    "Delete all Samas emails",
    "Please move the Samas emails to Trash",
    "Find emails about Samas and star them",
    "Find emails about Samas please delete them",
    "Find emails about Samas and mark them as read",
    "Which emails about Samas should I mark unread?",
    "Which emails about Samas should I delete?",
    "Review and approve the proposed work for inbox triage",
  ])("does not reinterpret non-search or mutating wording: %s", (utterance) => {
    expect(extractMailSearchIntent(utterance)).toBeNull();
  });

  it.each([
    "Which messages are related to Samas project?",
    "Search my messages for Samas",
    "Search Gmail for Samas emails",
    "Find Samas in Outlook mail",
    "Search Slack messages for Samas emails",
    "Look through Teams for Samas mail",
    "Find Samas in the Messages app",
    "Search my iMessage history for Samas emails",
    "Check SMS text messages for Samas mail",
  ])("does not guess Apple Mail from an ambiguous or competing source: %s", (utterance) => {
    expect(extractMailSearchIntent(utterance)).toBeNull();
  });

  it.each([
    "What emails mention Samas today?",
    "Search my mails for Samas last week",
    "Are there emails about Samas this month?",
    "Find Samas in my mail from the previous year",
  ])("rejects unsupported time scopes rather than dropping them: %s", (utterance) => {
    expect(extractMailSearchIntent(utterance)).toBeNull();
  });

  it("rejects oversized and control-character queries", () => {
    expect(extractMailSearchIntent(`Search my emails for ${"x".repeat(257)}`)).toBeNull();
    expect(extractMailSearchIntent("Search my emails for Samas\u0000project")).toBeNull();
  });
});
