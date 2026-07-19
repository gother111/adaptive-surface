import {
  createCalendarEvent,
  createNote,
  createReminder,
  loadCalendarEvents,
  loadCapabilityDiagnostics,
  loadMailMessages,
  loadNotes,
  loadReminders,
  openMailCompose,
  readLocalFile,
  readMailMessage,
  readNote,
  scanMailPage,
  searchContacts,
  searchLocalFiles,
} from "@/lib/context-api";
import { analyzeEmailMessage } from "@/local-context/email-analysis";
import { mergeCapabilityDiagnostics } from "@/local-context/capability-registry";
import {
  CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP,
  createCapabilityExceptionDashboard,
} from "@/local-context/capability-exception-dashboard";
import { runMailTopicSearch, type MailTopicSearchOutcome } from "@/local-context/mail-topic-search";
import {
  validateMailSearchPageContract,
  type MailSearchScanContract,
} from "@/local-context/mail-scan-contract";
import { contextRetrieve } from "@/context-fabric/fabric-api";
import type { RetrieveContextIntent } from "@/context-fabric/retrieve-intent";
import type { FoundationCommand, FoundationCommandMemory, PendingApproval } from "@/local-context/work-command-types";
import {
  isCurrentApprovalPresentationAcknowledgement,
  type ApprovalPresentationExecutionContext,
} from "@/local-context/approval-presentation-acknowledgement";
import {
  createPendingApprovalBinding,
  isCurrentPendingApprovalPreview,
  staleApprovalPreviewPatches,
} from "@/local-context/approval-binding";
import { assignWorkspaceLayout, shouldCommandBecomePrimary } from "@/workspace/layout/workspace-layout-engine";
import type { AppleCalendarEvent, AppleMailMessage, AppleNotePreview, AppleReminder, FileSearchQuery, MailboxRole, MailScanCursorV1, MailScanMessageV1, MailScanPageV1 } from "@/types/context";
import type { CompiledRetrieval, RankedResult } from "@/context-fabric/types";
import type { FoundationSurfaceProps, SurfaceInstance, WorkspacePatch, WorkspaceSession } from "@/workspace/types";

export interface FoundationCommandRunResult {
  patches: WorkspacePatch[];
  memory: FoundationCommandMemory;
}

export interface FoundationCommandExecutionPolicy {
  /**
   * Explicit user opt-in for reading data from native Apple apps. Omission is
   * intentionally fail-closed so a new caller cannot accidentally bypass the
   * privacy boundary.
   */
  appleAppBridgeEnabled: boolean;
  /** The user-selected local generation model used for bounded semantic review. */
  generationModelId?: string | null;
  /**
   * Ephemeral proof that the exact pending preview was mounted in the accepted
   * immediate Action Dock for this workspace generation. Omission is
   * intentionally fail-closed for approval execution.
   */
  approvalPresentation?: ApprovalPresentationExecutionContext | null;
}

const APPLE_APP_READ_COMMANDS = new Set<FoundationCommand["kind"]>([
  "show_daily_briefing",
  "show_payment_items",
  "prepare_next_meeting",
  "show_recent_emails",
  "search_mail",
  "create_email_triage_artifact",
  "open_latest_email",
  "summarize_latest_email",
  "create_email_summary_artifact",
  "show_today_calendar",
  "show_reminders",
  "show_recent_notes",
  "open_latest_note",
  "find_contacts",
]);

const MAIL_SEARCH_ROLES: MailboxRole[] = ["inbox", "junk", "trash", "archive", "sent", "other"];
const MAILBOX_ROLE_LABELS: Record<MailboxRole, string> = {
  inbox: "Inbox",
  junk: "Junk",
  trash: "Trash",
  archive: "Archive",
  sent: "Sent",
  other: "Other",
};
const MAX_MAIL_SEARCH_PAGES = 10;

export function isAppleAppReadCommand(command: FoundationCommand) {
  return APPLE_APP_READ_COMMANDS.has(command.kind);
}

export async function runFoundationCommand(
  command: FoundationCommand,
  session: WorkspaceSession,
  memory: FoundationCommandMemory,
  executionPolicy: FoundationCommandExecutionPolicy = { appleAppBridgeEnabled: false },
): Promise<FoundationCommandRunResult> {
  if (command.requiresApproval) {
    const pendingApproval = pendingFromCommand(command);
    return {
      memory: { ...memory, pendingApproval },
        patches: surfacePatches(session, command.surfaceKind, approvalProps(command, pendingApproval), command.utterance, command.layoutPreference),
    };
  }

  if (command.kind === "approve_pending_action") {
    return approvePendingAction(command, session, memory, executionPolicy.approvalPresentation);
  }

  if (command.kind === "cancel_pending_action") {
    return {
      memory: { ...memory, pendingApproval: undefined },
      patches: surfacePatches(session, command.surfaceKind, {
        title: "Pending action canceled",
        status: "available",
        command: command.utterance,
        adapter: command.adapter,
        summary: memory.pendingApproval
          ? "The pending local write action was cleared. Nothing was created."
          : "No pending approval was active. Nothing was created.",
        detail: {
          clearedAction: memory.pendingApproval?.kind ?? null,
          writesToDisk: false,
          externalWrite: false,
        },
      }, command.utterance, command.layoutPreference),
    };
  }

  if (command.kind === "clarify_voice_referent") {
    const prompt = typeof command.payload.prompt === "string"
      ? command.payload.prompt
      : "Which visible action should I review?";
    return {
      memory,
      patches: surfacePatches(session, command.surfaceKind, {
        title: "Clarification needed",
        status: "available",
        command: command.utterance,
        adapter: command.adapter,
        summary: prompt,
        detail: {
          reasonCode: command.payload.reasonCode ?? "ambiguous_voice_referent",
          externalWrite: false,
          writesToDisk: false,
          actionExecuted: false,
        },
      }, command.utterance, command.layoutPreference),
    };
  }

  if (isAppleAppReadCommand(command) && !executionPolicy.appleAppBridgeEnabled) {
    return result(session, command, memory, appleAppBridgeOptInProps(command));
  }

  try {
    switch (command.kind) {
      case "show_capability_status": {
        const diagnostics = await withTimeout(loadCapabilityDiagnostics(), command.adapter);
        const capabilities = mergeCapabilityDiagnostics(diagnostics);
        const exceptionDashboard = createCapabilityExceptionDashboard(diagnostics);
        const capabilityStatusProps = {
          title: "Capability status",
          status: "available" as const,
          command: command.utterance,
          adapter: command.adapter,
          summary: "Real local capability diagnostics. Google connectors are configuration-only.",
          items: capabilities.map((capability) => ({ ...capability })),
          ...(exceptionDashboard === null
            ? {}
            : { [CAPABILITY_EXCEPTION_DASHBOARD_SURFACE_PROP]: exceptionDashboard }),
        };
        return result(session, command, memory, capabilityStatusProps);
      }
      case "show_scaffolded_connector_status": {
        const connectorId = String(command.payload.connectorId ?? "unknown");
        const label = connectorLabel(connectorId);
        return result(session, command, memory, {
          title: `${label} connector`,
          status: "needs-configuration",
          command: command.utterance,
          adapter: command.adapter,
          provider: connectorId,
          summary: `${label} is not connected in this local app. It needs OAuth/client configuration before Adaptive Surface can load real data.`,
          detail: {
            connectorId,
            status: "needs-configuration",
            realDataLoaded: false,
          },
          items: [
            {
              label,
              status: "needs-configuration",
              provider: connectorId,
              doesNotWork: "No OAuth flow or token storage is configured in this repo.",
            },
          ],
          suggestedNextAction: "Use Apple/local sources for now, or add a verified OAuth connector before enabling this source.",
        });
      }
      case "show_daily_briefing": {
        const [messages, events, reminders] = await Promise.all([
          withTimeout(loadMailMessages({ limit: 5, unreadFirst: true }), "load_mail_messages"),
          withTimeout(loadCalendarEvents({ daysAhead: 1, limit: 10 }), "load_calendar_events"),
          withTimeout(loadReminders({ includeCompleted: false, limit: 10 }), "load_reminders"),
        ]);
        const body = dailyBriefingBody(messages, events, reminders);
        return result(session, command, {
          ...memory,
          latestEmailId: messages[0]?.id ?? memory.latestEmailId,
        }, {
          title: "Morning Briefing",
          status: "available",
          command: command.utterance,
          adapter: command.adapter,
          summary: `${messages.length} mail items, ${events.length} calendar events, and ${reminders.length} reminders checked.`,
          detail: {
            artifactType: "text/markdown",
            writesToDisk: false,
            mailCount: messages.length,
            calendarCount: events.length,
            reminderCount: reminders.length,
          },
          body,
        });
      }
      case "show_payment_items": {
        const [messages, reminders] = await Promise.all([
          withTimeout(loadMailMessages({ limit: 25, unreadFirst: true }), "load_mail_messages"),
          withTimeout(loadReminders({ includeCompleted: false, limit: 50 }), "load_reminders"),
        ]);
        const body = paymentAttentionBody(messages, reminders);
        return result(session, command, {
          ...memory,
          latestEmailId: messages[0]?.id ?? memory.latestEmailId,
        }, {
          title: "Payment Attention",
          status: "available",
          command: command.utterance,
          adapter: command.adapter,
          summary: "Recent mail and reminders were checked for payment, bill, invoice, receipt, and subscription signals.",
          detail: {
            artifactType: "text/markdown",
            writesToDisk: false,
            mailMatches: filterPaymentSignals(messages).length,
            reminderMatches: filterPaymentSignals(reminders).length,
          },
          body,
        });
      }
      case "prepare_next_meeting": {
        const events = await withTimeout(loadCalendarEvents({ daysAhead: 1, limit: 10 }), "load_calendar_events");
        const { notes, warning: notesWarning } = await loadOptionalMeetingNotes();
        const body = meetingPrepBody(events[0], notes[0], notesWarning);
        return result(session, command, {
          ...memory,
          latestNoteId: notes[0]?.id ?? memory.latestNoteId,
        }, {
          title: "Meeting Prep",
          status: events.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: events.length
            ? `Prepared a brief for ${String(events[0]?.title ?? "the next meeting")}${notesWarning ? " with Notes skipped." : "."}`
            : "No calendar event found for the next meeting window.",
          detail: {
            artifactType: "text/markdown",
            writesToDisk: false,
            eventId: events[0]?.id,
            noteId: notes[0]?.id,
            notesStatus: notesWarning ? "skipped" : "loaded",
            notesWarning,
          },
          body,
        });
      }
      case "show_recent_emails": {
        const messages = await withTimeout(loadMailMessages({ limit: 25, unreadFirst: true }), command.adapter);
        return result(session, command, { ...memory, latestEmailId: messages[0]?.id }, {
          title: "Recent emails",
          status: messages.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: messages.length ? `${messages.length} real Apple Mail messages loaded.` : "Apple Mail returned no messages.",
          items: messages.map((message) => ({ ...message })),
        });
      }
      case "search_mail": {
        const query = typeof command.payload.query === "string" ? command.payload.query.trim() : "";
        const topic = command.payload.topic === "job_search" ? "job_search" : null;
        if (!query && !topic) {
          throw new Error("invalid_search_keyword: A Mail subject/sender query is required.");
        }
        const sinceReceivedAtSeconds = resolveMailSearchStart(command.payload.sinceReceivedAtSeconds, topic);
        const beforeReceivedAtSeconds = resolveMailSearchEnd(
          command.payload.beforeReceivedAtSeconds,
          topic,
          sinceReceivedAtSeconds,
        );
        const windowLabel = resolveMailTopicWindowLabel(command.payload.windowLabel, topic);
        const requestedRoles = resolveMailSearchRoles(command.payload.mailboxRoles);
        if (topic && requestedRoles.includes("sent")) {
          throw new Error("invalid_mail_topic_scope: Received-window topic searches must exclude Sent mail.");
        }

        const messages = new Map<string, MailScanMessageV1>();
        let cursor: MailScanCursorV1 | null = null;
        let pagesScanned = 0;
        let discoveredMatches = 0;
        let searchComplete = false;
        let scanContract: MailSearchScanContract | null = null;

        while (pagesScanned < MAX_MAIL_SEARCH_PAGES) {
          const page: MailScanPageV1 = await withTimeout(scanMailPage({
            mailboxRoles: requestedRoles,
            pageSize: 100,
            cursor,
            includeBodies: false,
            ...(sinceReceivedAtSeconds === null ? {} : { sinceReceivedAtSeconds }),
            ...(beforeReceivedAtSeconds === null ? {} : { beforeReceivedAtSeconds }),
            subjectSenderKeyword: topic ? null : query,
          }), command.adapter);
          pagesScanned += 1;
          scanContract = validateMailSearchPageContract(
            page,
            topic ? null : query,
            requestedRoles,
            scanContract,
            sinceReceivedAtSeconds,
            beforeReceivedAtSeconds,
          );
          discoveredMatches = scanContract.discoveredInScope;
          for (const message of page.messages) {
            messages.set(message.id, message);
          }

          if (page.complete) {
            searchComplete = true;
            break;
          }
          if (!page.nextCursor) break;
          cursor = page.nextCursor;
        }

        if (topic) {
          const topicOutcome = await runMailTopicSearch({
            topic,
            messages: [...messages.values()],
            model: executionPolicy.generationModelId,
          });
          const completeCoverage = searchComplete && messages.size === discoveredMatches;
          return result(session, command, memory, mailTopicSearchProps({
            command,
            outcome: topicOutcome,
            requestedRoles,
            sinceReceivedAtSeconds: sinceReceivedAtSeconds as number,
            beforeReceivedAtSeconds: beforeReceivedAtSeconds as number,
            windowLabel: windowLabel as "today" | "yesterday",
            pagesScanned,
            discoveredInWindow: discoveredMatches,
            searchComplete: completeCoverage,
            scanContract,
          }));
        }

        const items = [...messages.values()].map((message) => ({
          id: message.id,
          subject: message.subject,
          sender: message.sender,
          mailbox: message.mailboxLabel,
          mailboxRole: message.mailboxRole,
          receivedAt: message.receivedAt,
          isRead: message.isRead,
        }));
        const noun = discoveredMatches === 1 ? "message" : "messages";
        const metadataScope = `subject and sender metadata ${describeMailboxRoleScope(requestedRoles)}`;
        const summary = searchComplete
          ? `${discoveredMatches} ${noun} matched "${query}" using ${metadataScope}. Message bodies were not searched.`
          : `Found ${discoveredMatches} ${noun} matching "${query}" using ${metadataScope}, but loaded only ${items.length} before the processing limit. Message bodies were not searched.`;
        const reasonCode = !searchComplete
          ? "search_processing_limit_reached"
          : discoveredMatches === 0
            ? "mail_search_zero_matches"
            : "mail_search_complete";

        return result(session, command, memory, {
          title: discoveredMatches === 0 ? `No mail matched "${query}"` : `Mail search: ${query}`,
          status: discoveredMatches === 0 && searchComplete ? "empty" : "available",
          command: command.utterance,
          adapter: command.adapter,
          summary,
          items,
          detail: {
            query,
            matchCount: discoveredMatches,
            returnedCount: items.length,
            searchedFields: ["subject", "sender"],
            searchedRoles: requestedRoles,
            pagesScanned,
            searchComplete,
            scanId: scanContract?.scanId ?? null,
            upperReceivedAtSeconds: scanContract?.upperReceivedAtSeconds ?? null,
            bodiesSearched: false,
            rawMailContentPersisted: false,
            writesToMailbox: false,
            reasonCode,
          },
          provenance: {
            owner: "control_plane",
            kind: "inbox_triage",
            source: "apple_mail",
            sourceCapabilityId: "mail.search",
          },
          suggestedNextAction: discoveredMatches === 0
            ? "Try another name or keyword. This search checks Mail subject and sender metadata, not message bodies."
            : searchComplete
              ? "Review the matching messages in this surface."
              : "Refine the keyword to reduce the result set, then search again.",
        });
      }
      case "create_email_triage_artifact": {
        const messages = await withTimeout(loadMailMessages({ limit: 25, unreadFirst: true }), "load_mail_messages");
        return result(session, command, { ...memory, latestEmailId: messages[0]?.id ?? memory.latestEmailId }, {
          title: emailTriageTitle(command.payload.mode),
          status: messages.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: messages.length
            ? `Created a read-only inbox triage artifact from ${messages.length} Apple Mail metadata rows.`
            : "Apple Mail returned no messages to triage.",
          detail: {
            artifactType: "text/markdown",
            source: "Apple Mail metadata",
            mailCount: messages.length,
            writesToDisk: false,
            externalWrite: false,
            writesToMailbox: false,
            fullBodiesRead: false,
            mode: command.payload.mode,
          },
          items: emailTriageItems(messages),
          body: emailTriageBody(command.utterance, messages, command.payload.mode),
          suggestedNextAction: messages.length
            ? "Review the in-app triage artifact. Ask for a specific latest-email summary if full-message evidence is needed."
            : "Run the command again after Mail metadata is available.",
        });
      }
      case "open_latest_email": {
        if (!memory.latestEmailId) {
          throw new Error("No latest email is loaded yet. Say \"Show recent emails\" first.");
        }
        const message = await withTimeout(readMailMessage(memory.latestEmailId), command.adapter);
        return result(session, command, memory, {
          title: message.subject || "Email detail",
          status: "available",
          command: command.utterance,
          adapter: command.adapter,
          summary: `From ${message.sender}`,
          detail: { ...message, body: undefined },
          body: message.body,
        });
      }
      case "summarize_latest_email": {
        if (!memory.latestEmailId) {
          throw new Error("No latest email is loaded yet. Say \"Show recent emails\" first.");
        }
        const message = await withTimeout(readMailMessage(memory.latestEmailId), "read_mail_message");
        const analysis = analyzeEmailMessage(message);
        return result(session, command, { ...memory, latestEmailAnalysis: analysis }, {
          title: "Latest email analysis",
          status: "available",
          command: command.utterance,
          adapter: command.adapter,
          summary: analysis.summary,
          detail: {
            subject: analysis.subject,
            sender: analysis.sender,
            receivedAt: analysis.receivedAt,
            mailbox: analysis.mailbox,
            requestedAction: analysis.requestedAction,
            relevanceJudgment: analysis.relevanceJudgment,
          },
          items: analysis.evidence.map((evidence, index) => ({
            title: `Evidence ${index + 1}`,
            preview: evidence,
          })),
          body: analysis.artifactBody,
        });
      }
      case "create_email_summary_artifact": {
        if (!memory.latestEmailAnalysis) {
          throw new Error("No latest email analysis is available yet. Say \"Summarize the latest email\" first.");
        }
        const analysis = memory.latestEmailAnalysis;
        return result(session, command, memory, {
          title: "Email analysis document",
          status: "available",
          command: command.utterance,
          adapter: command.adapter,
          summary: `Created an in-app text artifact from "${analysis.subject || "the latest email"}".`,
          detail: {
            sourceEmailId: analysis.sourceEmailId,
            sender: analysis.sender,
            subject: analysis.subject,
            artifactType: "text/markdown",
            writesToDisk: false,
          },
          body: analysis.artifactBody,
        });
      }
      case "unsupported_email_action": {
        const prohibitedOutcomes = Array.isArray(command.payload.prohibitedOutcomes)
          ? command.payload.prohibitedOutcomes.filter((item): item is string => typeof item === "string")
          : [];
        return result(session, command, memory, {
          title: "Email action not available yet",
          status: "not_implemented",
          command: command.utterance,
          adapter: command.adapter,
          summary: "No email was sent, forwarded, deleted, archived, labeled, reported, scheduled, or changed.",
          detail: {
            intent: command.payload.intent,
            confidence: command.payload.confidence,
            proposedAction: command.payload.proposedAction,
            confirmationRequirement: command.payload.confirmationRequirement,
            reversibility: command.payload.reversibility,
            externalWrite: false,
            writesToMailbox: false,
          },
          items: prohibitedOutcomes.map((outcome) => ({
            label: outcome,
            status: "prohibited",
          })),
          body: unsupportedEmailActionBody(command.payload, prohibitedOutcomes),
          suggestedNextAction: "Use implemented read-only mail commands such as show recent emails, open the latest email fully, summarize the latest email, or create a text document from the latest email summary.",
        });
      }
      case "show_today_calendar": {
        const events = await withTimeout(loadCalendarEvents({ daysAhead: 1, limit: 30 }), command.adapter);
        return result(session, command, memory, {
          title: "Today's calendar",
          status: events.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: events.length ? `${events.length} real Calendar events loaded.` : "Apple Calendar returned no events for today.",
          items: events.map(displayCalendarEvent),
        });
      }
      case "show_reminders": {
        const reminders = await withTimeout(loadReminders({ includeCompleted: false, limit: 50 }), command.adapter);
        return result(session, command, memory, {
          title: "Reminders",
          status: reminders.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: reminders.length ? `${reminders.length} real reminders loaded.` : "Apple Reminders returned no open reminders.",
          items: reminders.map((reminder) => ({ ...reminder })),
        });
      }
      case "show_recent_notes": {
        const notes = await withTimeout(loadNotes({ limit: 25 }), command.adapter);
        return result(session, command, { ...memory, latestNoteId: notes[0]?.id }, {
          title: "Recent notes",
          status: notes.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: notes.length ? `${notes.length} real Apple Notes loaded.` : "Apple Notes returned no notes.",
          items: notes.map((note) => ({ ...note })),
        });
      }
      case "open_latest_note": {
        if (!memory.latestNoteId) {
          throw new Error("No latest note is loaded yet. Say \"Show recent notes\" first.");
        }
        const note = await withTimeout(readNote(memory.latestNoteId), command.adapter);
        return result(session, command, memory, {
          title: note.title,
          status: "available",
          command: command.utterance,
          adapter: command.adapter,
          summary: note.folder,
          detail: { ...note, body: undefined },
          body: note.body,
        });
      }
      case "find_contacts": {
        const contacts = await withTimeout(searchContacts({ query: String(command.payload.query ?? ""), limit: 25 }), command.adapter);
        return result(session, command, memory, {
          title: "Contacts",
          status: contacts.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: contacts.length ? `${contacts.length} matching contacts found.` : "Apple Contacts returned no matches.",
          items: contacts.map((contact) => ({ ...contact })),
        });
      }
      case "show_files":
      case "search_files": {
        const files = await withTimeout(searchLocalFiles(command.payload as FileSearchQuery), command.adapter);
        return result(session, command, { ...memory, latestFilePath: files[0]?.path }, {
          title: command.kind === "show_files" ? `Files from ${command.payload.root ?? "trusted roots"}` : "File search",
          status: files.length ? "available" : "empty",
          command: command.utterance,
          adapter: command.adapter,
          summary: files.length ? `${files.length} real local files found.` : "No matching files found in trusted roots.",
          items: files.map((file) => ({ ...file })),
        });
      }
      case "retrieve_context": {
        const intent = retrieveIntentFromPayload(command.payload);
        const retrievalIntent = intent.presentation === "catchup" ? { ...intent, qualifiers: [] } : intent;
        try {
          const retrieval = await withTimeout(contextRetrieve(retrievalIntent), command.adapter);
          const results = retrieval.results;
          return result(session, command, memory, {
            title: retrievalTitle(retrievalIntent),
            status: results.length ? "available" : "empty",
            command: command.utterance,
            adapter: command.adapter,
            summary: results.length
              ? `${results.length} Context Fabric results returned from ${retrieval.plan.steps.length} planned steps.`
              : "Context Fabric returned no matching indexed results.",
            detail: contextRetrievalDetail(retrievalIntent, retrieval),
            retrieval,
            items: results.map(contextSearchResultItem),
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("Tauri desktop runtime")) {
            return result(session, command, memory, {
              title: "Context retrieval unavailable",
              status: "not_implemented",
              command: command.utterance,
              adapter: command.adapter,
              summary: "Context Fabric retrieval is available only inside the Adaptive Surface desktop runtime.",
              detail: contextRetrievalDetail(intent),
              suggestedNextAction: "Run this retrieval command in the desktop app after Context Fabric sources are indexed.",
            });
          }
          throw error;
        }
      }
      case "open_file_summary": {
        if (!memory.latestFilePath) {
          throw new Error("No file is selected yet. Say \"Show files from Desktop\" or \"Search Documents for PDF files\" first.");
        }
        const file = await withTimeout(readLocalFile({ path: memory.latestFilePath }), command.adapter);
        return result(session, command, memory, {
          title: file.file.name,
          status: file.supported ? "available" : "not_implemented",
          command: command.utterance,
          adapter: command.adapter,
          summary: file.supported ? `Read ${file.chunks.length} text chunks.` : file.error ?? "Unsupported file type.",
          detail: { ...file.file, error: file.error },
          body: file.contentPreview,
          error: file.error,
          suggestedNextAction: file.supported ? undefined : "Choose a .txt, .md, .json, .csv, or .html file.",
        });
      }
      case "unsupported_local_context": {
        return result(session, command, memory, {
          title: "Local context command not understood",
          status: "not_implemented",
          command: command.utterance,
          adapter: command.adapter,
          errorKind: "unsupported",
          didOpenExternalApp: false,
          summary: "This sounded like a local-context request, so it stayed in the foundation path instead of opening a legacy surface.",
          detail: { ...command.payload },
          suggestedNextAction: "Try: find email about Samas, show recent emails, show my calendar, show reminders, show notes, find contact Yurii, or show files from Desktop.",
        });
      }
      default:
        throw new Error(`Command ${command.kind} is not implemented in the foundation runner.`);
    }
  } catch (error) {
    return {
      memory,
      patches: surfacePatches(session, command.surfaceKind, errorProps(command, error), command.utterance, command.layoutPreference),
    };
  }
}

function retrievalTitle(intent: RetrieveContextIntent) {
  if (intent.presentation === "catchup") {
    return `What changed since ${intent.timeConstraint.label ?? "yesterday"}`;
  }

  return intent.surfaceHint === "asset_browser" ? "Context assets" : "Context search";
}

function retrieveIntentFromPayload(payload: Record<string, unknown>): RetrieveContextIntent {
  const intent = payload.intent;
  if (!intent || typeof intent !== "object" || (intent as Partial<RetrieveContextIntent>).action !== "retrieve") {
    throw new Error("Missing retrieve context intent payload.");
  }
  return intent as RetrieveContextIntent;
}

function contextRetrievalDetail(intent: RetrieveContextIntent, retrieval?: CompiledRetrieval): Record<string, unknown> {
  return {
    targetKinds: intent.targetKinds.join(", "),
    qualifiers: intent.qualifiers.join(", ") || "none",
    timeConstraint: intent.timeConstraint.label ?? intent.timeConstraint.kind,
    surfaceHint: intent.surfaceHint,
    presentation: intent.presentation,
    confidence: intent.confidence,
    compiledAt: retrieval?.plan.compiledAt ?? null,
    planSteps: retrieval?.plan.steps.map((step) => ({
      index: step.index,
      channel: step.channel,
      rationale: step.rationale,
      query: step.query,
    })) ?? [],
    perStepCounts: retrieval?.perStepCounts ?? [],
    resultCount: retrieval?.results.length ?? 0,
    writesToDisk: false,
    externalWrite: false,
  };
}

function contextSearchResultItem(result: RankedResult): Record<string, unknown> {
  const object = result.object;
  const evidenceLabels = result.evidence.map((evidence) => evidence.label).filter(Boolean);
  return {
    id: object.id,
    title: object.title,
    subtitle: object.source.uri ?? object.source.externalId,
    kind: object.kind,
    source: object.source.adapter,
    score: Number(result.score.toFixed(3)),
    timestamp: object.time.modifiedAt,
    preview: object.summary ?? object.textPreview ?? evidenceLabels[0] ?? null,
    evidence: evidenceLabels,
  };
}

function dailyBriefingBody(
  messages: AppleMailMessage[],
  events: AppleCalendarEvent[],
  reminders: AppleReminder[],
) {
  return [
    "# Morning Briefing",
    "",
    "Source: Apple Mail, Apple Calendar, Apple Reminders",
    "Artifact: in-app only",
    "writesToDisk: false",
    "",
    "## Mail",
    ...briefingLines(messages, (message) => `${String(message.subject ?? "Untitled email")} - ${String(message.sender ?? "Unknown sender")}`),
    "",
    "## Calendar",
    ...briefingLines(events, (event) => `${String(event.title ?? "Untitled event")} - ${String(event.startAt ?? "No start time")}`),
    "",
    "## Reminders",
    ...briefingLines(reminders, (reminder) => `${String(reminder.title ?? "Untitled reminder")} - ${String(reminder.dueAt ?? "No due date")}`),
  ].join("\n");
}

function briefingLines<T>(items: T[], format: (item: T) => string) {
  if (!items.length) return ["- Nothing found."];
  return items.slice(0, 5).map((item) => `- ${format(item)}`);
}

function paymentAttentionBody(messages: AppleMailMessage[], reminders: AppleReminder[]) {
  const mailMatches = filterPaymentSignals(messages);
  const reminderMatches = filterPaymentSignals(reminders);
  return [
    "# Payment Attention",
    "",
    "Source: Apple Mail, Apple Reminders",
    "Artifact: in-app only",
    "writesToDisk: false",
    "",
    "## Mail Matches",
    ...briefingLines(mailMatches, (message) => `${String(message.subject ?? "Untitled email")} - ${String(message.sender ?? "Unknown sender")}`),
    "",
    "## Reminder Matches",
    ...briefingLines(reminderMatches, (reminder) => `${String(reminder.title ?? "Untitled reminder")} - ${String(reminder.dueAt ?? "No due date")}`),
  ].join("\n");
}

function emailTriageTitle(mode: unknown) {
  switch (mode) {
    case "extract_records":
      return "Inbox triage records";
    case "organize_context":
      return "Inbox triage context";
    case "compare_options":
      return "Inbox triage options";
    case "plan_next_steps":
      return "Inbox triage plan";
    case "draft_artifact":
      return "Inbox triage draft";
    case "review_approval":
      return "Inbox triage review";
    case "coordinate_action":
      return "Inbox triage action";
    case "track_status":
      return "Inbox triage status";
    default:
      return "Inbox triage catch-up";
  }
}

function emailTriageItems(messages: AppleMailMessage[]) {
  return messages.slice(0, 8).map((message) => ({
    subject: message.subject || "Untitled email",
    sender: message.sender || "Unknown sender",
    mailbox: message.mailbox,
    receivedAt: message.receivedAt,
    isRead: message.isRead,
  }));
}

function emailTriageBody(utterance: string, messages: AppleMailMessage[], mode: unknown) {
  const unread = messages.filter((message) => !message.isRead);
  const recentLines = messages.slice(0, 8).map((message, index) => {
    const readState = message.isRead ? "read" : "unread";
    return `${index + 1}. ${String(message.subject || "Untitled email")} - ${String(message.sender || "Unknown sender")} (${readState}${message.receivedAt ? `, ${message.receivedAt}` : ""})`;
  });
  const modeLabel = emailTriageModeLabel(mode);

  return [
    `# ${emailTriageTitle(mode)}`,
    "",
    `Request: ${utterance}`,
    "Source: Apple Mail metadata",
    "Artifact: in-app only",
    "writesToDisk: false",
    "externalWrite: false",
    "writesToMailbox: false",
    "fullBodiesRead: false",
    "",
    "## Summary",
    messages.length
      ? `${messages.length} recent messages were loaded for ${modeLabel}. ${unread.length} are currently unread in the metadata sample.`
      : "No recent messages were available from Apple Mail metadata.",
    "",
    ...emailTriageModeSection(mode, messages),
    "",
    "## Sources Used",
    ...(recentLines.length ? recentLines : ["- No mail metadata rows were returned."]),
    "",
    "## Assumptions",
    "- This is a metadata-only triage pass; it uses sender, subject, mailbox, read state, timestamps, and previews when available.",
    "- Full message bodies, attachments, and thread history were not read.",
    "- No reply, send, archive, delete, label, unsubscribe, reminder, or mailbox mutation has run.",
    "",
    "## Gaps",
    "- Message-body evidence requires opening or summarizing a specific email.",
    "- Thread-level decisions require a thread-aware mail adapter before they can be proven.",
    "- Priority is inferred from metadata signals only, so ambiguous messages should be reviewed by the user.",
    "",
    "## Options",
    "- Review unread or newest messages first when speed matters.",
    "- Open and summarize one specific latest email when evidence quality matters.",
    "- Convert confirmed follow-ups into a draft or reminder only after a preview and explicit approval.",
    "",
    "## Next Steps",
    "- Pick the highest-risk or newest message from the source list.",
    "- Ask for a latest-email summary if the next decision depends on body text.",
    "- Keep external actions paused until the exact draft, reminder, or mailbox change is previewed.",
  ].join("\n");
}

function emailTriageModeSection(mode: unknown, messages: AppleMailMessage[]) {
  const oldest = messages.at(-1)?.receivedAt ?? "oldest sampled message";
  const newest = messages[0]?.receivedAt ?? "newest sampled message";

  switch (mode) {
    case "plan_next_steps":
      return [
        "## Operating Plan",
        "- Owner: user reviews and chooses the next message; Adaptive Surface only prepares previews until approval.",
        `- Date range: metadata sample spans ${oldest} to ${newest}.`,
        "- Dependencies: Apple Mail metadata is available; full bodies and attachments require a specific follow-up command.",
        "- Constraints: no reply, send, archive, delete, label, file, reminder, or external-app write is allowed from this artifact.",
        "- Checkpoint 1: confirm whether the newest unread message is the right starting point.",
        "- Checkpoint 2: request a full latest-email summary only when body evidence is needed.",
        "- Fallback path: if metadata is ambiguous, keep the item in review instead of committing to a conclusion.",
      ];
    case "draft_artifact":
      return [
        "## Draft Artifact",
        "- Draft status: preview only.",
        "- Working version: Inbox triage draft v1.",
        `- Input scope: ${messages.length} Apple Mail metadata rows, not full message bodies.`,
        "- Suggested sections: source list, inferred priorities, open decisions, missing evidence, proposed next action, approval boundary.",
        "- Approval boundary: the draft can be revised in-app, but no external write or mailbox change happens until a later explicit approval step.",
        "",
        "## First Version",
        "- Priority lane: start with unread or newest messages from the source list.",
        "- Records lane: capture decisions or commitments only after a body-level summary proves them.",
        "- Follow-up lane: turn a confirmed item into a draft, reminder, or task only after previewing the exact content.",
        "- Evidence lane: mark ambiguous metadata as needs-review instead of inventing owners, dates, or intent.",
      ];
    case "review_approval":
      return [
        "## Review and Approval Check",
        "- Approval status: not approved. This artifact is a review preview only.",
        "- Criteria: source grounding, explicit uncertainty, no invented commitments, no silent mailbox change, and no external action without later approval.",
        "- Evidence scope: Apple Mail metadata only; full message bodies, attachments, and thread history were not read.",
        "",
        "## Findings",
        "- Evidence gap: metadata can show candidates for review, but cannot prove body-level decisions, commitments, or correctness.",
        "- Approval risk: approving the proposed work now would be premature because criteria have not been satisfied with body-level evidence.",
        "- Scope risk: the request mentions proposed work, but no authoritative external work item or approved action record was provided to compare against.",
        "",
        "## Proposed Corrections",
        "- Keep the proposed work in preview and mark it not approved.",
        "- Ask for a specific message or artifact summary when body-level evidence is needed.",
        "- Require a later explicit approval step before any reply, reminder, file, mailbox, or external action runs.",
      ];
    case "coordinate_action":
      return [
        "## Action Coordination Preview",
        "- Execution status: not executed. No approved action record with exact target, recipient, permission, timing, and rollback path was provided.",
        "- Scope: inbox triage only, using Apple Mail metadata as context.",
        "- Target: unresolved until the user selects a specific message, thread, draft, reminder, label, or mailbox change.",
        "- Recipients/values: unresolved; metadata alone is not enough to infer who should receive, own, or approve an action.",
        "- Permissions: no reply, send, archive, delete, label, file, reminder, or external-app write is allowed from this artifact.",
        "- Timing: no scheduled or immediate action has been started.",
        "",
        "## Required Confirmation",
        "- Confirm the exact action type, target item, recipient or owner, timing, and success criteria.",
        "- Preview the exact body, reminder, label, file, or mailbox change before execution.",
        "- Require a separate explicit approval before dispatching any external, irreversible, or high-impact step.",
        "",
        "## Result, Exceptions, and Rollback",
        "- Result: no action executed.",
        "- Exception log: approved action details are missing, so execution is blocked by policy.",
        "- Rollback path: no rollback is needed because no external or mailbox state changed.",
      ];
    case "track_status": {
      const unreadCount = messages.filter((message) => !message.isRead).length;
      return [
        "## Status and Exceptions View",
        "- Current status: review needed. This is a metadata-only status pass, not a completed triage state.",
        "- Authoritative signal: Apple Mail metadata from the local adapter.",
        "- Evidence limits: full message bodies, attachments, and thread history were not read.",
        `- Freshness window: sampled metadata spans ${oldest} to ${newest}.`,
        "",
        "## Explicit Thresholds",
        `- Unread threshold: breach when unread metadata rows are greater than 0; current sample has ${unreadCount}.`,
        "- Evidence threshold: any decision, commitment, or exception that depends on body text remains unproven until a specific message is opened or summarized.",
        "- Action threshold: no automated remediation is allowed without a preview and explicit approval.",
        "",
        "## Emerging Exceptions",
        "- Unread or newest messages should be treated as possible exceptions until reviewed.",
        "- Sender/subject-only signals are noisy; promotional, notification, and application-status messages need separate review lanes.",
        "- Metadata can indicate possible follow-up pressure, but cannot prove urgency, ownership, or deadline correctness.",
        "",
        "## Trends and Follow-Ups",
        "- Trend: use the sampled date range and repeated senders/subjects as weak signals only.",
        "- Required follow-up: choose one high-risk message for body-level summary before taking action.",
        "- Stale/noise handling: mark ambiguous signals as needs-review rather than escalating or remediating automatically.",
      ];
    }
    default:
      return [
        "## Review Frame",
        "- Separate observed metadata from proposed next actions.",
        "- Treat every proposed action as uncommitted until the user approves a specific preview.",
      ];
  }
}

function emailTriageModeLabel(mode: unknown) {
  switch (mode) {
    case "extract_records":
      return "extracting key decisions, records, and open requests";
    case "organize_context":
      return "organizing work and context";
    case "compare_options":
      return "comparing available triage options";
    case "plan_next_steps":
      return "planning next steps";
    case "draft_artifact":
      return "drafting a reviewable business artifact";
    case "review_approval":
      return "reviewing proposed work without approving it";
    case "coordinate_action":
      return "coordinating an approved action without executing it";
    case "track_status":
      return "tracking progress, risks, and exceptions";
    default:
      return "catching up on inbox triage";
  }
}

function filterPaymentSignals<T extends object>(items: T[]) {
  return items.filter((item) => /\b(payment|bill|invoice|receipt|subscription|klarna|due|amount)\b/i.test(JSON.stringify(item)));
}

async function loadOptionalMeetingNotes() {
  try {
    return { notes: await withTimeout(loadNotes({ limit: 5 }), "load_notes"), warning: undefined };
  } catch (error) {
    return { notes: [] as AppleNotePreview[], warning: optionalSourceWarning("Notes", error) };
  }
}

function optionalSourceWarning(source: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const metadata = parseProviderError(message);
  const exact = message.match(/exactError=(.*)$/)?.[1] ?? message;
  return `${source} skipped${metadata.errorKind ? ` (${metadata.errorKind})` : ""}: ${exact}`;
}

function displayCalendarEvent(event: AppleCalendarEvent) {
  const notes = sanitizeCalendarNotes(event.notes);
  return {
    ...event,
    notes: notes || undefined,
  };
}

function sanitizeCalendarNotes(notes: unknown) {
  const raw = typeof notes === "string" ? notes.trim() : "";
  if (!raw) return "";

  return compactWhitespace(raw)
    .replace(/-::~.*?~::-/g, " ")
    .replace(/\bJoin with Google Meet:\s*https?:\/\/\S+/gi, " ")
    .replace(/\bOr dial:\s*\([^)]*\)\s*\+?[\d\s-]+/gi, " ")
    .replace(/\bPIN:\s*[\d#]+/gi, " ")
    .replace(/\bMore phone numbers:\s*https?:\/\/\S+/gi, " ")
    .replace(/\bLearn more about Meet at:\s*https?:\/\/\S+/gi, " ")
    .replace(/\bPlease do not edit this section\.?/gi, " ")
    .replace(/https?:\/\/(?:meet|tel|support)\.google\.com\/\S+/gi, " ")
    .replace(/[-:~]{6,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactWhitespace(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function unsupportedEmailActionBody(payload: Record<string, unknown>, prohibitedOutcomes: string[]) {
  return [
    "# Email Action Guard",
    "",
    `intent: ${String(payload.intent ?? "email.unsupported")}`,
    `proposedAction: ${String(payload.proposedAction ?? "No executable action available.")}`,
    `confidence: ${String(payload.confidence ?? "medium")}`,
    `reversibility: ${String(payload.reversibility ?? "no external action ran")}`,
    `confirmationRequirement: ${String(payload.confirmationRequirement ?? "required before external action")}`,
    "externalWrite: false",
    "writesToMailbox: false",
    "",
    "## Prohibited Outcomes",
    ...(prohibitedOutcomes.length ? prohibitedOutcomes.map((outcome) => `- ${outcome}`) : ["- send_before_preview"]),
  ].join("\n");
}

function meetingPrepBody(event: AppleCalendarEvent | undefined, note: AppleNotePreview | undefined, notesWarning?: string) {
  const calendarNotes = sanitizeCalendarNotes(event?.notes);
  return [
    "# Meeting Prep",
    "",
    "Source: Apple Calendar, Apple Notes (optional)",
    "Artifact: in-app only",
    "writesToDisk: false",
    "",
    "## Next Meeting",
    event ? `- ${String(event.title ?? "Untitled event")} at ${String(event.startAt ?? "unknown time")}` : "- No upcoming meeting found.",
    event?.location ? `- Location: ${String(event.location)}` : "- Location: not provided.",
    calendarNotes ? `- Calendar notes: ${calendarNotes}` : "- Calendar notes: none.",
    "",
    "## Relevant Note",
    notesWarning ? `- ${notesWarning}` : note ? `- ${String(note.title ?? "Untitled note")}: ${String(note.preview ?? "")}` : "- No recent note found.",
    "",
    "## Suggested Focus",
    "- Confirm the meeting purpose.",
    "- Bring up unresolved blockers.",
    "- Capture follow-up tasks before leaving the meeting.",
  ].join("\n");
}

async function approvePendingAction(
  command: FoundationCommand,
  session: WorkspaceSession,
  memory: FoundationCommandMemory,
  approvalPresentation: ApprovalPresentationExecutionContext | null | undefined,
): Promise<FoundationCommandRunResult> {
  const pending = memory.pendingApproval;
  if (!pending) {
    return {
      memory,
        patches: surfacePatches(session, "command_error", {
        title: "No pending approval",
        status: "adapter_error",
        command: command.utterance,
        adapter: "approval",
        error: "There is no pending write action to approve.",
        permissionHint: "Start a create command first.",
      }, command.utterance, command.layoutPreference),
    };
  }

  if (!isCurrentPendingApprovalPreview(command, pending, session)) {
    return {
      memory: { ...memory, pendingApproval: undefined },
      patches: [
        ...staleApprovalPreviewPatches(pending, session),
        ...surfacePatches(session, "command_error", {
          title: "Approval preview is no longer current",
          status: "adapter_error",
          command: command.utterance,
          adapter: "approval",
          error: "The pending action did not match a visible, current consequence preview.",
          permissionHint: "Review the current surface and request the action again.",
          detail: {
            actionExecuted: false,
            externalWrite: false,
            staleApprovalCleared: true,
          },
        }, command.utterance, command.layoutPreference),
      ],
    };
  }

  if (!isCurrentApprovalPresentationAcknowledgement(
    approvalPresentation,
    pending,
    session,
  )) {
    return {
      memory,
      patches: surfacePatches(session, "command_error", {
        title: "Approval review not acknowledged",
        status: "adapter_error",
        command: command.utterance,
        adapter: "approval",
        error: "The exact pending action has not been mounted in the current Action Dock.",
        permissionHint: "Review the current consequence preview in the Action Dock, then approve again.",
        detail: {
          actionExecuted: false,
          externalWrite: false,
          presentationAcknowledged: false,
          pendingApprovalRetained: true,
        },
      }, command.utterance, command.layoutPreference),
    };
  }

  try {
    const response =
      pending.kind === "create_calendar_event"
        ? await createCalendarEvent(pending.request)
        : pending.kind === "create_reminder"
          ? await createReminder(pending.request)
          : pending.kind === "open_mail_compose"
            ? await openMailCompose(pending.request)
            : await createNote(pending.request);

    const receiptSurfaceKind =
      pending.kind === "create_note"
        ? "note_detail"
        : pending.kind === "create_reminder"
          ? "reminder_list"
          : pending.kind === "open_mail_compose"
            ? "approval"
            : "calendar_day";

    return {
      memory: { ...memory, pendingApproval: undefined },
      patches: surfacePatches(session, receiptSurfaceKind, {
        title: "Approved action completed",
        status: response.ok ? "available" : "adapter_error",
        command: pending.utterance,
        adapter: pending.kind,
        didOpenExternalApp: pending.kind === "open_mail_compose",
        summary: response.message,
        detail: {
          ...response,
          reversibility: receiptReversibility(pending.kind),
          executedAt: new Date().toISOString(),
        },
      }, command.utterance, command.layoutPreference),
    };
  } catch (error) {
    return {
      memory,
      patches: surfacePatches(session, "command_error", errorProps({ ...command, adapter: pending.kind }, error), command.utterance, command.layoutPreference),
    };
  }
}

function receiptReversibility(kind: PendingApproval["kind"]): string {
  switch (kind) {
    case "create_calendar_event":
      return "Reversible: delete the event in Calendar.";
    case "create_reminder":
      return "Reversible: delete the reminder in Reminders.";
    case "create_note":
      return "Reversible: delete the note in Notes.";
    case "open_mail_compose":
      return "Nothing was sent. Close the draft in Mail to discard it.";
  }
}

function resolveMailSearchRoles(value: unknown): MailboxRole[] {
  // Older direct callers predate the typed mailbox scope. Keep their behavior
  // broad, while treating any explicitly supplied malformed scope as unsafe.
  if (value === undefined) return [...MAIL_SEARCH_ROLES];
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("invalid_mail_search_roles: At least one supported Mail mailbox role is required.");
  }

  const roles: MailboxRole[] = [];
  for (const role of value) {
    if (typeof role !== "string" || !MAIL_SEARCH_ROLES.includes(role as MailboxRole)) {
      throw new Error(`invalid_mail_search_roles: Unsupported Mail mailbox role ${String(role)}.`);
    }
    if (roles.includes(role as MailboxRole)) {
      throw new Error(`invalid_mail_search_roles: Duplicate Mail mailbox role ${role}.`);
    }
    roles.push(role as MailboxRole);
  }
  return roles;
}

function resolveMailSearchStart(value: unknown, topic: "job_search" | null): number | null {
  if (value === undefined || value === null) {
    if (topic) {
      throw new Error("invalid_mail_topic_window: A received-at start time is required for a topic search.");
    }
    return null;
  }
  if (!Number.isSafeInteger(value) || Number(value) <= 0) {
    throw new Error("invalid_mail_search_window: The received-at start time must be a positive integer.");
  }
  return Number(value);
}

function resolveMailSearchEnd(
  value: unknown,
  topic: "job_search" | null,
  sinceReceivedAtSeconds: number | null,
): number | null {
  if (value === undefined || value === null) {
    if (topic) {
      throw new Error("invalid_mail_topic_window: A received-at end time is required for a topic search.");
    }
    return null;
  }
  if (!Number.isSafeInteger(value) || Number(value) <= 0) {
    throw new Error("invalid_mail_search_window: The received-at end time must be a positive integer.");
  }
  const end = Number(value);
  if (sinceReceivedAtSeconds !== null && end <= sinceReceivedAtSeconds) {
    throw new Error("invalid_mail_search_window: The received-at end time must be after the start time.");
  }
  return end;
}

function resolveMailTopicWindowLabel(
  value: unknown,
  topic: "job_search" | null,
): "today" | "yesterday" | null {
  if (!topic) return null;
  if (value !== "today" && value !== "yesterday") {
    throw new Error("invalid_mail_topic_window: A supported topic-window label is required.");
  }
  return value;
}

interface MailTopicSearchPropsOptions {
  command: FoundationCommand;
  outcome: MailTopicSearchOutcome;
  requestedRoles: MailboxRole[];
  sinceReceivedAtSeconds: number;
  beforeReceivedAtSeconds: number;
  windowLabel: "today" | "yesterday";
  pagesScanned: number;
  discoveredInWindow: number;
  searchComplete: boolean;
  scanContract: MailSearchScanContract | null;
}

function mailTopicSearchProps(options: MailTopicSearchPropsOptions): FoundationSurfaceProps {
  const {
    command,
    outcome,
    requestedRoles,
    sinceReceivedAtSeconds,
    beforeReceivedAtSeconds,
    windowLabel,
    pagesScanned,
    discoveredInWindow,
    searchComplete,
    scanContract,
  } = options;
  const matchCount = outcome.matches.length;
  const needsReviewCount = outcome.needsReview.length;
  const exactZero = searchComplete
    && matchCount === 0
    && needsReviewCount === 0
    && (outcome.modelStatus === "used" || outcome.modelStatus === "not_needed");
  const title = exactZero
    ? `No job-application emails found ${windowLabel}`
    : matchCount === 1
      ? `1 job-application email received ${windowLabel}`
      : matchCount > 1
        ? `${matchCount} job-application emails received ${windowLabel}`
        : needsReviewCount > 0
          ? `${needsReviewCount} received ${needsReviewCount === 1 ? "email needs" : "emails need"} review`
          : `The ${windowLabel} job-search email check is incomplete`;
  const summary = mailTopicSummary({
    exactZero,
    matchCount,
    needsReviewCount,
    discoveredInWindow,
    searchComplete,
    modelStatus: outcome.modelStatus,
    windowLabel,
  });
  const reasonCode = !searchComplete
    ? "mail_topic_scan_incomplete"
    : outcome.modelStatus === "unavailable"
      ? "mail_topic_model_unavailable"
      : outcome.modelStatus === "partial"
        ? "mail_topic_model_partial"
        : needsReviewCount > 0
          ? "mail_topic_needs_review"
          : exactZero
            ? "mail_topic_zero_matches"
            : "mail_topic_matches_found";
  const items: Array<Record<string, unknown>> = [
    ...outcome.matches.map((item) => ({
      id: item.message.id,
      subject: item.message.subject,
      sender: item.message.sender,
      mailbox: item.message.mailboxLabel,
      mailboxRole: item.message.mailboxRole,
      receivedAt: item.message.receivedAt,
      isRead: item.message.isRead,
      activityType: mailTopicCategoryLabel(item.category),
      category: item.category,
      preview: item.reason,
      confidenceBand: item.confidenceBand,
      reviewStatus: "matched",
      classificationSource: item.source,
      warnings: item.warnings,
    })),
    ...outcome.needsReview.map((item) => ({
      id: item.message.id,
      subject: item.message.subject,
      sender: item.message.sender,
      mailbox: item.message.mailboxLabel,
      mailboxRole: item.message.mailboxRole,
      receivedAt: item.message.receivedAt,
      isRead: item.message.isRead,
      activityType: "Needs review",
      category: "unknown",
      preview: item.reason,
      confidenceBand: "low",
      reviewStatus: "needs_review",
      warnings: item.warnings,
    })),
  ];

  return {
    title,
    status: exactZero ? "empty" : "available",
    command: command.utterance,
    adapter: command.adapter,
    provider: "Apple Mail + local Ollama",
    summary,
    items,
    detail: {
      topic: "job_search",
      window: windowLabel,
      windowStart: new Date(sinceReceivedAtSeconds * 1_000).toISOString(),
      windowEndExclusive: new Date(beforeReceivedAtSeconds * 1_000).toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      searchedRoles: requestedRoles,
      sentExcluded: true,
      pagesScanned,
      discoveredInWindow,
      matchCount,
      returnedCount: items.length,
      deterministicMatches: outcome.prelabeledCount,
      classifiedByLocalModel: outcome.classifiedByModelCount,
      unrelatedCount: outcome.notRelatedCount,
      needsReviewCount,
      bodiesRequested: outcome.bodiesRequestedCount,
      bodiesAvailable: outcome.bodiesAvailableCount,
      bodiesUnavailable: outcome.bodiesUnavailableCount,
      modelStatus: outcome.modelStatus,
      modelId: outcome.modelId,
      modelBatches: outcome.batches,
      modelRetries: outcome.retries,
      modelLatencyMs: outcome.latencyMs,
      warnings: outcome.warnings,
      searchComplete,
      scanId: scanContract?.scanId ?? null,
      upperReceivedAtSeconds: scanContract?.upperReceivedAtSeconds ?? null,
      bodiesSearched: outcome.bodiesRequestedCount > 0,
      rawMailContentPersisted: false,
      writesToMailbox: false,
      reasonCode,
    },
    provenance: {
      owner: "control_plane",
      kind: "inbox_triage",
      source: "apple_mail",
      sourceCapabilityId: "mail.search",
    },
    suggestedNextAction: exactZero
      ? `No job-application activity was confirmed in received Mail ${windowLabel}.`
      : needsReviewCount > 0 || !searchComplete
        ? "Review the unresolved messages shown here; the app has not hidden them or claimed a false zero."
        : "Review the matching job-search messages shown here.",
  };
}

function mailTopicSummary(input: {
  exactZero: boolean;
  matchCount: number;
  needsReviewCount: number;
  discoveredInWindow: number;
  searchComplete: boolean;
  modelStatus: MailTopicSearchOutcome["modelStatus"];
  windowLabel: "today" | "yesterday";
}) {
  const receivedNoun = input.discoveredInWindow === 1 ? "email" : "emails";
  const matchNoun = input.matchCount === 1 ? "match" : "matches";
  if (input.exactZero) {
    return `Checked all ${input.discoveredInWindow} ${receivedNoun} received ${input.windowLabel} across the selected Mail folders. No job-application activity was found. Sent mail was excluded.`;
  }
  if (!input.searchComplete) {
    return `Found ${input.matchCount} confirmed ${matchNoun} among the loaded emails, but the received-${input.windowLabel} scan was not complete. This is not a zero-match result.`;
  }
  if (input.matchCount > 0) {
    return `Found ${input.matchCount} confirmed job-search ${matchNoun} among ${input.discoveredInWindow} ${receivedNoun} received ${input.windowLabel}.${input.needsReviewCount ? ` ${input.needsReviewCount} more ${input.needsReviewCount === 1 ? "message needs" : "messages need"} review.` : ""} Sent mail was excluded.`;
  }
  const modelReason = input.modelStatus === "unavailable"
    ? "the local classifier was unavailable"
    : input.modelStatus === "partial"
      ? "the local classifier completed only part of the review"
      : "the evidence was ambiguous";
  return `No confirmed job-search match yet. ${input.needsReviewCount} of ${input.discoveredInWindow} received ${receivedNoun} still ${input.needsReviewCount === 1 ? "needs" : "need"} review because ${modelReason}. Sent mail was excluded.`;
}

function mailTopicCategoryLabel(category: MailTopicSearchOutcome["matches"][number]["category"]) {
  switch (category) {
    case "interview_invite": return "Interview invitation";
    case "scheduling": return "Interview scheduling";
    case "recruiter_outreach": return "Recruiter outreach";
    case "application_receipt": return "Application receipt";
    case "assessment": return "Assessment or take-home";
    case "rejection": return "Rejection";
    case "offer": return "Offer";
    case "follow_up": return "Application follow-up";
    default: return "Other job-search activity";
  }
}

function describeMailboxRoleScope(roles: readonly MailboxRole[]) {
  const labels = roles.map((role) => MAILBOX_ROLE_LABELS[role]);
  if (labels.length === 1) return `in ${labels[0]}`;
  if (labels.length === 2) return `across ${labels[0]} and ${labels[1]}`;
  return `across ${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}

function result(
  session: WorkspaceSession,
  command: FoundationCommand,
  memory: FoundationCommandMemory,
  props: FoundationSurfaceProps,
): FoundationCommandRunResult {
  return {
    memory,
    patches: surfacePatches(session, command.surfaceKind, {
      didOpenExternalApp: false,
      ...props,
    }, command.utterance, command.layoutPreference),
  };
}

function appleAppBridgeOptInProps(command: FoundationCommand): FoundationSurfaceProps {
  return {
    title: "Apple app access is off",
    status: "needs-configuration",
    command: command.utterance,
    adapter: command.adapter,
    didOpenExternalApp: false,
    summary: "No Mail, Calendar, Notes, Reminders, or Contacts data was read because the Apple app bridge is off.",
    detail: {
      privacyGate: "apple_app_bridge_opt_in",
      bridgeEnabled: false,
      readAttempted: false,
      adapterCalled: false,
      externalWrite: false,
      writesToDisk: false,
    },
    suggestedNextAction: "Open Settings and explicitly enable the Apple app bridge, then run this command again.",
  };
}

function approvalProps(command: FoundationCommand, pendingApproval: PendingApproval): FoundationSurfaceProps {
  return {
    title: "Approval required",
    status: "needs_approval",
    command: command.utterance,
    adapter: command.adapter,
    summary: "Review this local write action. Say \"approve\" or \"approve it\" to run exactly this preview.",
    approval: {
      actionId: pendingApproval.kind,
      label: pendingApproval.kind.replace(/_/g, " "),
      preview: { ...pendingApproval.request },
      previewRevision: pendingApproval.previewRevision,
    },
    detail: { ...pendingApproval.request },
  };
}

function errorProps(command: Pick<FoundationCommand, "utterance" | "adapter">, error: unknown): FoundationSurfaceProps {
  const message = error instanceof Error ? error.message : String(error);
  const metadata = parseProviderError(message);
  const guidance = providerFailureGuidance(command.adapter, metadata.provider, message);
  const errorKind = guidance.errorKind ?? metadata.errorKind;
  return {
    title: providerFailureTitle(command.adapter),
    status: errorKind === "unsupported"
      ? "not_implemented"
      : errorKind === "permission" || message.toLowerCase().includes("not authorized") || message.toLowerCase().includes("permission")
        ? "permission_error"
        : "adapter_error",
    command: command.utterance,
    adapter: command.adapter,
    provider: metadata.provider,
    didOpenExternalApp: metadata.didOpenExternalApp,
    errorKind,
    error: message,
    summary: guidance.summary,
    suggestedNextAction: guidance.suggestedNextAction,
    permissionHint: errorKind === "permission" ? guidance.suggestedNextAction : undefined,
  };
}

function providerFailureTitle(adapter: string) {
  const normalized = adapter.toLowerCase();
  if (normalized.includes("mail")) return "Mail needs attention";
  if (normalized.includes("calendar")) return "Calendar needs attention";
  if (normalized.includes("reminder")) return "Reminders need attention";
  if (normalized.includes("notes")) return "Notes needs attention";
  if (normalized.includes("contact")) return "Contacts need attention";
  if (normalized.includes("file")) return "Files need attention";
  return "This request needs attention";
}

function providerFailureGuidance(
  adapter: string,
  provider: string | undefined,
  message: string,
): Pick<FoundationSurfaceProps, "summary" | "suggestedNextAction" | "errorKind"> {
  const lower = message.toLowerCase();
  const target = `${adapter} ${provider ?? ""} ${message}`.toLowerCase();

  if (target.includes("calendar")) {
    if (lower.includes("timeout") || lower.includes("timed out")) {
      return {
        summary: "Calendar permission or data loading timed out.",
        suggestedNextAction: "Retry the Calendar command. If a macOS prompt is visible, answer it before the adapter timeout.",
        errorKind: "timeout",
      };
    }
    return {
      summary: "Calendar access is not available to the Adaptive Surface app process.",
      suggestedNextAction: "Allow Adaptive Surface in System Settings > Privacy & Security > Calendars, then run the Calendar command again.",
      errorKind: "permission",
    };
  }

  if (target.includes("reminder")) {
    if (lower.includes("timeout") || lower.includes("timed out")) {
      return {
        summary: "Reminders permission or data loading timed out.",
        suggestedNextAction: "Retry the Reminders command. If a macOS prompt is visible, answer it before the adapter timeout.",
        errorKind: "timeout",
      };
    }
    return {
      summary: "Reminders access is not available to the Adaptive Surface app process.",
      suggestedNextAction: "Allow Adaptive Surface in System Settings > Privacy & Security > Reminders, then run the Reminders command again.",
      errorKind: "permission",
    };
  }

  if (target.includes("contact")) {
    if (lower.includes("timeout") || lower.includes("timed out")) {
      return {
        summary: "Contacts permission or data loading timed out.",
        suggestedNextAction: "Retry the contact search. If a macOS prompt is visible, answer it before the adapter timeout.",
        errorKind: "timeout",
      };
    }
    return {
      summary: "Contacts access is not available to the Adaptive Surface app process.",
      suggestedNextAction: "Allow Adaptive Surface in System Settings > Privacy & Security > Contacts, then run the contact search again.",
      errorKind: "permission",
    };
  }

  if (target.includes("mail") || target.includes("envelopeindex")) {
    if (lower.includes("operation not permitted") || lower.includes("os error 1") || lower.includes("full_disk_access_missing")) {
      return {
        summary: "Mail metadata is blocked by macOS Full Disk Access.",
        suggestedNextAction: "Add Adaptive Surface to System Settings > Privacy & Security > Full Disk Access. In dev, also add the terminal or dev runner used by npm run tauri:dev.",
        errorKind: "permission",
      };
    }
    if (lower.includes("not running")) {
      return {
        summary: "Mail fallback is available only when Mail is already running.",
        suggestedNextAction: "Open Mail yourself if you want the AppleScript fallback, or grant Full Disk Access so Adaptive Surface can read the local Envelope Index without opening Mail.",
        errorKind: "unavailable",
      };
    }
    if (lower.includes("automation")) {
      return {
        summary: "Mail AppleScript fallback needs Automation permission.",
        suggestedNextAction: "Allow Adaptive Surface to control Mail in System Settings > Privacy & Security > Automation, or use Full Disk Access for the Envelope Index path.",
        errorKind: "permission",
      };
    }
    return {
      summary: "Mail metadata is unavailable from the local Envelope Index and the non-opening fallback did not succeed.",
      suggestedNextAction: "Run \"Show capability status\" to inspect the Mail adapter details.",
    };
  }

  if (target.includes("notes")) {
    if (lower.includes("fallback_requires_notes_running")) {
      return {
        summary: "Notes can be read in this build only while the Notes app is already open.",
        suggestedNextAction: "Open Notes, return to Adaptive Surface, and try again.",
        errorKind: "unavailable",
      };
    }
    if (lower.includes("fallback_requires_automation")) {
      return {
        summary: "Local Notes database decoding is not implemented, and the fallback needs Automation permission.",
        suggestedNextAction: "Allow Adaptive Surface to control Notes in System Settings > Privacy & Security > Automation, then retry while Notes is running.",
        errorKind: "permission",
      };
    }
    if (lower.includes("fallback_timeout")) {
      return {
        summary: "Notes fallback timed out.",
        suggestedNextAction: "Retry after confirming Notes is responsive, or wait for local Notes database decoding to be implemented.",
        errorKind: "timeout",
      };
    }
    return {
      summary: "Notes reading is limited in this build.",
      suggestedNextAction: "Open Notes, allow Automation if macOS asks, then try again.",
      errorKind: "unsupported",
    };
  }

  return {
    summary: "The local adapter failed before returning data.",
    suggestedNextAction: "Run \"Show capability status\" to inspect the adapter.",
  };
}

function pendingFromCommand(command: FoundationCommand): PendingApproval {
  const binding = createPendingApprovalBinding(
    command.kind === "create_calendar_event"
      ? "create_calendar_event"
      : command.kind === "create_reminder"
        ? "create_reminder"
        : "create_note",
    `foundation-${command.surfaceKind}`,
  );
  if (command.kind === "create_calendar_event") {
    return { ...binding, kind: "create_calendar_event", request: command.payload as unknown as PendingApproval["request"], utterance: command.utterance } as PendingApproval;
  }
  if (command.kind === "create_reminder") {
    return { ...binding, kind: "create_reminder", request: command.payload as unknown as PendingApproval["request"], utterance: command.utterance } as PendingApproval;
  }
  return { ...binding, kind: "create_note", request: command.payload as unknown as PendingApproval["request"], utterance: command.utterance } as PendingApproval;
}

function surfacePatches(
  session: WorkspaceSession,
  surfaceKind: string,
  props: FoundationSurfaceProps,
  utterance: string,
  layoutPreference?: FoundationCommand["layoutPreference"],
): WorkspacePatch[] {
  const now = Date.now();
  const surface = createFoundationSurface(session, surfaceKind, props, now, utterance, layoutPreference);
  const shouldBecomePrimary = surface.role === "primary";
  return [
    {
      type: "UPSERT_SURFACE",
      surface,
    },
    ...(shouldBecomePrimary ? [{ type: "SET_PRIMARY_SURFACE" as const, surfaceId: surface.id }] : []),
    { type: "STORE_CONTEXT_RESULT", key: surfaceKind, value: props },
  ];
}

function createFoundationSurface(
  session: WorkspaceSession,
  surfaceKind: string,
  props: FoundationSurfaceProps,
  now: number,
  utterance: string,
  layoutPreference?: FoundationCommand["layoutPreference"],
): SurfaceInstance {
  const startOver = /\b(start over|clear|new workspace)\b/i.test(utterance);
  const layout = commandLayout(surfaceKind, layoutPreference, startOver);

  return {
    id: `foundation-${surfaceKind}`,
    kind: surfaceKind as SurfaceInstance["kind"],
    role: layout.role,
    zone: layout.zone,
    status: "active",
    createdAt: now,
    updatedAt: now,
    props: { ...props },
  };
}

function commandLayout(surfaceKind: string, layoutPreference: FoundationCommand["layoutPreference"] | undefined, startOver: boolean) {
  if (layoutPreference === "supporting") return assignWorkspaceLayout({ kind: surfaceKind as SurfaceInstance["kind"] }, { makePrimary: false });
  if (layoutPreference === "temporary") return { role: "temporary" as const, zone: "bottomDock" as const };
  return assignWorkspaceLayout({ kind: surfaceKind as SurfaceInstance["kind"] }, {
    makePrimary: startOver || shouldCommandBecomePrimary(surfaceKind as SurfaceInstance["kind"]),
  });
}

function connectorLabel(connectorId: string) {
  if (connectorId === "gmail") return "Gmail";
  if (connectorId === "google.calendar") return "Google Calendar";
  if (connectorId === "google.drive") return "Google Drive";
  return "Connector";
}

async function withTimeout<T>(promise: Promise<T>, adapter: string, timeoutMs = 12_000): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`provider=${adapter} errorKind=timeout didOpenExternalApp=false exactError=Adapter timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function parseProviderError(message: string) {
  return {
    provider: message.match(/provider=([^ ]+)/)?.[1],
    didOpenExternalApp: message.match(/didOpenExternalApp=(true|false)/)?.[1] === "true",
    errorKind: normalizeErrorKind(message.match(/errorKind=([A-Za-z]+)/)?.[1]),
  };
}

function normalizeErrorKind(value?: string): FoundationSurfaceProps["errorKind"] | undefined {
  if (!value) return undefined;
  const lower = value.toLowerCase();
  if (lower === "permission" || lower === "unavailable" || lower === "adapter" || lower === "timeout" || lower === "unsupported") {
    return lower;
  }
  return undefined;
}
