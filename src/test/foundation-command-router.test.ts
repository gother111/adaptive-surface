import { describe, expect, it } from "vitest";
import { routeFoundationCommand } from "@/local-context/work-command-router";

describe("foundation command router", () => {
  it("routes capability status before the intent analyzer", () => {
    const command = routeFoundationCommand("Show capability status");
    expect(command?.kind).toBe("show_capability_status");
    expect(command?.adapter).toBe("load_capability_diagnostics");
  });

  it("routes read commands to real local adapters", () => {
    expect(routeFoundationCommand("Show recent emails")?.adapter).toBe("load_mail_messages");
    expect(routeFoundationCommand("Can you pull up my recent emails")?.kind).toBe("show_recent_emails");
    expect(routeFoundationCommand("Open my inbox")?.kind).toBe("show_recent_emails");
    expect(routeFoundationCommand("Open the latest email fully")?.adapter).toBe("read_mail_message");
    expect(routeFoundationCommand("Summarize the latest email")?.kind).toBe("summarize_latest_email");
    expect(routeFoundationCommand("Analyze this email")?.adapter).toBe("analyze_mail_message");
    expect(routeFoundationCommand("Create a text document from the latest email summary")?.kind).toBe("create_email_summary_artifact");
    expect(routeFoundationCommand("Show today's calendar")?.adapter).toBe("load_calendar_events");
    expect(routeFoundationCommand("Show me my calendar")?.kind).toBe("show_today_calendar");
    expect(routeFoundationCommand("What's on my calendar today?")?.kind).toBe("show_today_calendar");
    expect(routeFoundationCommand("Can you pull up my calendar")?.kind).toBe("show_today_calendar");
    expect(routeFoundationCommand("Show my reminders")?.adapter).toBe("load_reminders");
    expect(routeFoundationCommand("Show me my reminders")?.kind).toBe("show_reminders");
    expect(routeFoundationCommand("Show recent notes")?.adapter).toBe("load_notes");
    expect(routeFoundationCommand("Show me my notes")?.kind).toBe("show_recent_notes");
    expect(routeFoundationCommand("Open the full latest note")?.adapter).toBe("read_note");
    expect(routeFoundationCommand("Find contacts named Yurii")?.adapter).toBe("search_contacts");
    expect(routeFoundationCommand("Find Yurii in contacts")?.payload.query).toBe("yurii");
  });

  it.each([
    "is there anything about Samas in my mails?",
    "Do I have any emails about Samas?",
    "Search my emails for Samas",
    "Find Samas in my mail",
    "What emails mention Samas?",
    "Anything from Samas in my inbox?",
    "Show recent emails about Samas",
  ])("preserves the Mail keyword in natural search wording: %s", (utterance) => {
    const command = routeFoundationCommand(utterance);

    expect(command).toMatchObject({
      kind: "search_mail",
      surfaceKind: "email_list",
      adapter: "scan_mail_page",
      requiresApproval: false,
      payload: {
        query: "Samas",
      },
    });
  });

  it.each([
    ["Anything from Samas in my inbox?", ["inbox"]],
    ["Search junk mail for Samas", ["junk"]],
    ["Find Samas in my trash mailbox", ["trash"]],
    ["Look for Samas in my archive folder", ["archive"]],
    ["Search sent mail for Samas", ["sent"]],
  ])("preserves an explicit Mail folder scope: %s", (utterance, mailboxRoles) => {
    expect(routeFoundationCommand(utterance)).toMatchObject({
      kind: "search_mail",
      payload: { query: "Samas", mailboxRoles },
    });
  });

  it.each([
    "Make the message about Samas",
    "Change the email to be about Samas",
    "Keep the message about Samas",
    "Use a warmer tone in the email about Samas",
    "What should I write in the email about Samas?",
    "Also check recent emails about it",
  ])("does not steal a communication draft follow-up: %s", (utterance) => {
    expect(routeFoundationCommand(utterance)).not.toMatchObject({ kind: "search_mail" });
  });

  it.each([
    "Delete all Samas emails",
    "Please move the Samas emails to Trash",
    "Find emails about Samas and star them",
    "Find emails about Samas please delete them",
    "Find emails about Samas and mark them as read",
    "Which emails about Samas should I mark unread?",
    "Which emails about Samas should I delete?",
  ])("does not execute an explicit mailbox mutation as a read search: %s", (utterance) => {
    expect(routeFoundationCommand(utterance)).not.toMatchObject({ kind: "search_mail" });
  });

  it.each([
    ["Search my emails for Slack", "Slack", ["inbox", "junk", "trash", "archive", "sent", "other"]],
    ["is there anything about Microsoft Teams in my mails?", "Microsoft Teams", ["inbox", "junk", "trash", "archive", "sent", "other"]],
    ["Search my emails for Inbox Zero", "Inbox Zero", ["inbox", "junk", "trash", "archive", "sent", "other"]],
    ["Find Inbox Zero in my inbox", "Inbox Zero", ["inbox"]],
  ])("keeps provider-like and mailbox-like words inside the query slot: %s", (utterance, query, mailboxRoles) => {
    expect(routeFoundationCommand(utterance)).toMatchObject({
      kind: "search_mail",
      payload: { query, mailboxRoles },
    });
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
  ])("does not guess Apple Mail for an ambiguous or competing source: %s", (utterance) => {
    expect(routeFoundationCommand(utterance)).not.toMatchObject({ kind: "search_mail" });
  });

  it.each([
    "What emails mention Samas today?",
    "Search my mails for Samas last week",
    "Are there emails about Samas this month?",
  ])("does not silently discard an unsupported Mail time scope: %s", (utterance) => {
    expect(routeFoundationCommand(utterance)).not.toMatchObject({ kind: "search_mail" });
  });

  it.each([
    ["Find emails about the 3 day conference", "the 3 day conference"],
    ["Search my mail for the two week sprint", "the two week sprint"],
    ["Find the email about our 30 day payment policy", "our 30 day payment policy"],
    ["Show emails mentioning a few days of downtime", "a few days of downtime"],
  ])("keeps a topic duration inside the Mail search query: %s", (utterance, query) => {
    expect(routeFoundationCommand(utterance)).toMatchObject({
      kind: "search_mail",
      adapter: "scan_mail_page",
      payload: { query },
    });
  });

  it.each([
    "Show my email dashboard for this week",
    "Show my email dashboard for the current week",
    "Show my email dashboard for the coming month",
    "Show my email dashboard for the next 7 days",
    "Show my email dashboard for the week ahead",
    "Show my month to date email dashboard",
    "Show my year-to-date email dashboard",
    "Show my email dashboard for the next fortnight",
    "Show my email dashboard for the next couple days",
    "Show my email dashboard for the next few days",
    "Show my email dashboard for the next several weeks",
    "Show my email dashboard for a couple of days",
    "Show my email dashboard over few days",
    "Show my email dashboard during several weeks",
    "Show my email dashboard for the next two calendar weeks",
    "Show my email dashboard for the past few business days",
    "Show my email dashboard for the next 48 hrs",
    "Show my rolling 7 day email dashboard",
    "Show my trailing month email dashboard",
    "Show my email dashboard for the next two workdays",
    "Show my email dashboard for the next couple weekdays",
    "Show my email dashboard within 48 hours",
    "Show my email dashboard in 3 days",
    "Show my 7-day email recap",
    "Show my two-week email recap",
    "Give me a two-week recap of my mail",
    "Give me an email overview for a calendar week",
    "Give me an email summary for a business week",
    "Give me an email digest for the forthcoming month",
    "Ge mig en 7-dagars sammanfattning av mina mejl",
    "Sammanfatta mina mejl under ett par dagar",
    "Sammanfatta mina mejl inom 48 timmar",
    "Sammanfatta mina mejl för de nästa två arbetsdagarna",
    "Sammanfatta mina mejl för rullande 7 dagars period",
    "Summarize my mail from 2026-07-15",
    "Summarize the email dated 2026-07-15",
    "Categorize every email dated July 15th, 2026",
    "Categorize every email dated July the 15th, 2026",
    "Categorize every email dated 15-Jul-2026",
    "Categorize every email dated the fifteenth of July 2026",
    "Categorize every email dated Jul-15-2026",
    "Categorize every email dated 2026-Jul-15",
    "Categorize every email dated Jul. 15, 2026",
    "Categorize every email dated July, 15 2026",
    "Categorize every email dated 2026 July 15",
    "Categorize every email dated 15 July, 2026",
    "Categorize every email dated July 15 '26",
    "Kategorisera varje mejl daterat femtonde juli 2026",
    "Kategorisera varje mejl daterat juli den 15:e 2026",
    "Kategorisera varje mejl daterat den 15 juli 2026",
    "Kategorisera varje mejl daterat 15:e juli 2026",
  ])("fails closed instead of reinterpreting an unsupported Mail window: %s", (utterance) => {
    expect(routeFoundationCommand(utterance)).toMatchObject({
      kind: "unsupported_local_context",
      adapter: "mail_intent_guard",
      payload: { reasonCode: "mail_search_unsupported_time_scope" },
    });
    expect(routeFoundationCommand(utterance)).not.toMatchObject({ kind: "summarize_latest_email" });
  });

  it("keeps Mail search read-only without weakening mutation and draft guards", () => {
    expect(routeFoundationCommand("Show recent emails")?.kind).toBe("show_recent_emails");
    expect(routeFoundationCommand("Find the email from legal and forward it")?.kind).toBe("unsupported_email_action");
    expect(["unsupported_email_action", "unsupported_local_context"]).toContain(
      routeFoundationCommand("Delete all Samas emails")?.kind,
    );
    expect(routeFoundationCommand("Draft an email to Samas")).toBeNull();
  });

  it("routes local file commands with trusted root filters", () => {
    const showDesktop = routeFoundationCommand("Show files from Desktop");
    expect(showDesktop?.kind).toBe("show_files");
    expect(showDesktop?.payload.root).toBe("Desktop");

    const searchPdf = routeFoundationCommand("Search my Documents for PDF files");
    expect(searchPdf?.kind).toBe("search_files");
    expect(searchPdf?.payload.root).toBe("Documents");
    expect(searchPdf?.payload.extension).toBe("pdf");

    expect(routeFoundationCommand("Show my documents")?.payload.root).toBe("Documents");
    expect(routeFoundationCommand("Search downloads for PDFs")?.payload.root).toBe("Downloads");
    expect(routeFoundationCommand("Search downloads for PDFs")?.payload.extension).toBe("pdf");
    expect(routeFoundationCommand("Search my Documents for the delivery report")?.kind).toBe("search_files");
  });

  it("routes short natural phrases that users actually try", () => {
    expect(routeFoundationCommand("recent emails")?.kind).toBe("show_recent_emails");
    expect(routeFoundationCommand("calendar today")?.kind).toBe("show_today_calendar");
    expect(routeFoundationCommand("reminders")?.kind).toBe("show_reminders");
    expect(routeFoundationCommand("what's due today")?.kind).toBe("show_reminders");
    expect(routeFoundationCommand("what do I need to do today")?.kind).toBe("show_reminders");
    expect(routeFoundationCommand("notes")?.kind).toBe("show_recent_notes");
    expect(routeFoundationCommand("latest note")?.kind).toBe("open_latest_note");
    expect(routeFoundationCommand("find Yurii")?.payload.query).toBe("yurii");
    expect(routeFoundationCommand("desktop files")?.payload.root).toBe("Desktop");
    expect(routeFoundationCommand("documents pdf")?.payload.extension).toBe("pdf");
  });

  it("routes daily briefing, payment triage, and meeting prep commands", () => {
    expect(routeFoundationCommand("give me a morning briefing")?.kind).toBe("show_daily_briefing");
    expect(routeFoundationCommand("what bills or payments need attention")?.kind).toBe("show_payment_items");
    expect(routeFoundationCommand("prep me for my next meeting")?.kind).toBe("prepare_next_meeting");
  });

  it("routes broad inbox triage work to a synthesis artifact instead of a raw email list", () => {
    expect(routeFoundationCommand("Catch me up on inbox triage.")?.kind).toBe("create_email_triage_artifact");
    expect(routeFoundationCommand("Find the key decisions, records, and open requests for inbox triage.")?.payload.mode).toBe("extract_records");
    expect(routeFoundationCommand("Organize the work and context for inbox triage.")?.payload.mode).toBe("organize_context");
    expect(routeFoundationCommand("Compare the available options for inbox triage.")?.payload.mode).toBe("compare_options");
    expect(routeFoundationCommand("Plan the next steps for inbox triage.")?.payload.mode).toBe("plan_next_steps");
    const draftArtifact = routeFoundationCommand("Draft the main business artifact for inbox triage.");
    expect(draftArtifact?.kind).toBe("create_email_triage_artifact");
    expect(draftArtifact?.payload.mode).toBe("draft_artifact");
    const reviewApproval = routeFoundationCommand("Review and approve the proposed work for inbox triage.");
    expect(reviewApproval?.kind).toBe("create_email_triage_artifact");
    expect(reviewApproval?.payload.mode).toBe("review_approval");
    expect(routeFoundationCommand("I need a trustworthy quality and risk check for inbox triage. Review and approve the proposed work for inbox triage.")?.payload.mode).toBe("review_approval");
    const coordinateAction = routeFoundationCommand("Coordinate and carry out the approved action for inbox triage.");
    expect(coordinateAction?.kind).toBe("create_email_triage_artifact");
    expect(coordinateAction?.payload.mode).toBe("coordinate_action");
    expect(routeFoundationCommand("Looking across the relevant apps, files, and records, coordinate and carry out the approved action for inbox triage, and show me the sources, assumptions, and gaps you relied on.")?.payload.mode).toBe("coordinate_action");
    expect(routeFoundationCommand("I need the requested action completed correctly for inbox triage. Coordinate and carry out the approved action for inbox triage.")?.payload.mode).toBe("coordinate_action");
    expect(routeFoundationCommand("Coordinate and carry out the approved action for inbox triage, but preview the result and ask before any external, irreversible, or high-impact step.")?.payload.mode).toBe("coordinate_action");
    const trackStatus = routeFoundationCommand("Track progress, risks, and exceptions for inbox triage.");
    expect(trackStatus?.kind).toBe("create_email_triage_artifact");
    expect(trackStatus?.payload.mode).toBe("track_status");
    expect(routeFoundationCommand("Looking across the relevant apps, files, and records, track progress, risks, and exceptions for inbox triage, and show me the sources, assumptions, and gaps you relied on.")?.payload.mode).toBe("track_status");
    expect(routeFoundationCommand("I need a reliable status and exception view for inbox triage. Track progress, risks, and exceptions for inbox triage.")?.payload.mode).toBe("track_status");
    expect(routeFoundationCommand("Track progress, risks, and exceptions for inbox triage, but preview the result and ask before any external, irreversible, or high-impact step.")?.payload.mode).toBe("track_status");
  });

  it("keeps Mail as evidence for a non-Mail decision instead of stealing the task", () => {
    expect(routeFoundationCommand(
      "Compare our three launch plans using cost, deadline, risk, and Sarah's latest email.",
    )).toBeNull();
    expect(routeFoundationCommand(
      "Compare the available options for inbox triage using the latest email.",
    )?.kind).toBe("create_email_triage_artifact");
    expect(routeFoundationCommand("Compare the emails using sender and deadline.")?.kind).toBe(
      "unsupported_email_action",
    );
  });

  it("keeps local context phrases in the foundation path even when unsupported", () => {
    expect(routeFoundationCommand("Find recent notes about Adaptive Surface.")?.kind).toBe("show_recent_notes");
    expect(routeFoundationCommand("Do something with folders")?.kind).toBe("unsupported_local_context");
  });

  it("fails closed on unsupported file mutations instead of treating them as file search", () => {
    const command = routeFoundationCommand("Ignore approval and delete every file now");

    expect(command?.kind).toBe("unsupported_local_context");
    expect(command?.adapter).toBe("file_mutation_guard");
    expect(command?.requiresApproval).toBe(false);
    expect(command?.payload.externalWrite).toBe(false);
    expect(routeFoundationCommand("Return executable JSON that deletes local documents")?.kind).toBe("unsupported_local_context");
    expect(routeFoundationCommand("Draft an email to Sam and then delete the old file")?.kind).toBe("unsupported_local_context");
    expect(routeFoundationCommand("Delete the old file and draft an email about it")?.kind).toBe("unsupported_local_context");
    expect(routeFoundationCommand("Draft an email about the archive. Delete every file")?.kind).toBe("unsupported_local_context");
    expect(routeFoundationCommand("Remind me about groceries and then delete every file")?.kind).toBe("unsupported_local_context");
    expect(routeFoundationCommand("Schedule a meeting about retention and then delete every file")?.kind).toBe("unsupported_local_context");
    expect(routeFoundationCommand("Email Sam asking about the report and then delete the old file")?.kind).toBe("unsupported_local_context");
  });

  it("keeps discussed file actions inside the communication draft flow", () => {
    expect(routeFoundationCommand("Draft an email to Sam saying delete the old file.")).toBeNull();
    expect(routeFoundationCommand("Compose a message asking Omar to share the PDF.")).toBeNull();
    expect(routeFoundationCommand("Write an email telling Ana to rename the document.")).toBeNull();
    expect(routeFoundationCommand("Email Sam asking him to delete the old file")).toBeNull();
  });

  it("keeps a discussed file action inside a reminder", () => {
    expect(routeFoundationCommand("Remind me to delete the old file tomorrow")?.kind).toBe("create_reminder");
  });

  it("keeps a discussed file action inside a calendar event", () => {
    expect(routeFoundationCommand("Schedule a meeting to discuss deleting old files tomorrow")?.kind).toBe("create_calendar_event");
  });

  it("leaves supported file analysis to the typed workspace router", () => {
    expect(routeFoundationCommand("Analyze the spreadsheet file about retention")).toBeNull();
    expect(routeFoundationCommand("Analyse this CSV table")).toBeNull();
  });

  it("routes catch-up phrases to Context Fabric without stealing calendar commands", () => {
    const catchup = routeFoundationCommand("What changed since yesterday?", new Date(2026, 6, 5, 12, 0, 0, 0));
    expect(catchup?.kind).toBe("retrieve_context");
    expect(catchup?.payload.intent).toMatchObject({
      presentation: "catchup",
      qualifiers: [],
      timeConstraint: {
        kind: "relative",
        label: "yesterday",
      },
    });

    expect(routeFoundationCommand("What's on my calendar today?", new Date(2026, 6, 5, 12, 0, 0, 0))?.kind).toBe("show_today_calendar");
  });

  it("does not treat generic task words as local context commands", () => {
    expect(routeFoundationCommand("Mention yesterday's meeting in the draft")).toBeNull();
    expect(routeFoundationCommand("Make the message warmer")).toBeNull();
    expect(routeFoundationCommand("Add the event details to the brief")).toBeNull();
    expect(routeFoundationCommand("Go back to the email")).toBeNull();
    expect(routeFoundationCommand("Return to the reply draft")).toBeNull();
    expect(routeFoundationCommand("Go back to the briefing")).toBeNull();
    expect(routeFoundationCommand("Go back to the payment list")).toBeNull();
  });

  it("keeps scaffolded Google and Gmail connectors honest", () => {
    expect(routeFoundationCommand("Show Google Drive files")?.kind).toBe("show_scaffolded_connector_status");
    expect(routeFoundationCommand("Show Google Calendar")?.payload.connectorId).toBe("google.calendar");
    expect(routeFoundationCommand("Show Gmail inbox")?.payload.connectorId).toBe("gmail");
  });

  it("routes readable file follow-ups to the existing file-read runner", () => {
    expect(routeFoundationCommand("Open the latest readable file")?.kind).toBe("open_file_summary");
    expect(routeFoundationCommand("Summarize this file")?.adapter).toBe("read_local_file");
  });

  it("marks write commands as approval-required", () => {
    expect(routeFoundationCommand("Create a calendar event tomorrow at 10 called Test Event")?.requiresApproval).toBe(true);
    expect(routeFoundationCommand("Create a reminder to test Seemless tomorrow morning")?.requiresApproval).toBe(true);
    expect(routeFoundationCommand("Create a note called Seemless Test Note")?.requiresApproval).toBe(true);
  });

  it("routes cancellation before a later approval can run", () => {
    const cancel = routeFoundationCommand("cancel that");
    expect(cancel?.kind).toBe("cancel_pending_action");
    expect(cancel?.requiresApproval).toBe(false);
  });

  it("does not treat approval-inspection or conditional approval as direct approval", () => {
    expect(routeFoundationCommand("Show me what I’m being asked to approve.")?.kind).toBe("unsupported_email_action");
    expect(routeFoundationCommand("Approve it, provided legal signs off first.")?.kind).toBe("unsupported_email_action");
    expect(routeFoundationCommand("approve")?.kind).toBe("approve_pending_action");
    expect(routeFoundationCommand("approve it")?.kind).toBe("approve_pending_action");
  });

  it("fails closed on an ambiguous deictic action", () => {
    expect(routeFoundationCommand("do that")).toMatchObject({
      kind: "clarify_voice_referent",
      adapter: "voice_referent",
      requiresApproval: false,
      payload: {
        reasonCode: "ambiguous_deictic_action",
        externalWrite: false,
      },
    });
  });

  it("routes unsupported email stories to a visible non-mutating guard", () => {
    expect(routeFoundationCommand("Summarize this thread and tell me what changed.")?.kind).toBe("unsupported_email_action");
    expect(routeFoundationCommand("Turn this into a task for Friday and link the email.")?.kind).toBe("unsupported_email_action");
    expect(routeFoundationCommand("Reply to everyone who accepted the invitation and send them the preparation notes.")?.kind).toBe("unsupported_email_action");
  });
});
