import { classifyFoundationIntent } from "@/local-context/foundation-intent-router";
import type { FoundationCommand } from "@/local-context/work-command-types";
import { resolveSpokenDateRange, resolveSpokenDateTime } from "@/lib/spoken-datetime";
import { parseRetrieveIntent } from "@/context-fabric/retrieve-intent";
import {
  extractMailSearchIntent,
  extractMailTopicSearchIntent,
  extractUnsupportedMailTimeScope,
} from "@/local-context/mail-search-intent";

export function routeFoundationCommand(utterance: string, now: Date = new Date()): FoundationCommand | null {
  const text = utterance.toLowerCase().replace(/\s+/g, " ").trim();

  if (/\b(go back to|return to|keep)\b.*\b(email|draft|reply)\b/.test(text)) {
    return null;
  }

  if (isDirectApprovalCommand(text)) {
    return command("approve_pending_action", utterance, "approval", "approval", false, {});
  }

  if (isAmbiguousDeicticAction(text)) {
    return command("clarify_voice_referent", utterance, "command_error", "voice_referent", false, {
      reasonCode: "ambiguous_deictic_action",
      prompt: "Which visible action should I review?",
      externalWrite: false,
    });
  }

  if (isEmailDraftCorrection(text)) {
    return null;
  }

  if (isCancelCommand(text)) {
    return command("cancel_pending_action", utterance, "approval", "approval", false, {});
  }

  if (isUnsupportedFileMutation(text)) {
    return command("unsupported_local_context", utterance, "unsupported_context", "file_mutation_guard", false, {
      reason: "File mutations are not available through the local-context router.",
      normalizedText: text,
      externalWrite: false,
    });
  }

  if (/\b(draft|write|compose|start).*\b(email|mail|message)\b/.test(text) || /^email\b/.test(text)) {
    return null;
  }

  if (/\b(create|add).*\bcalendar event\b/.test(text) || /\b(schedule|book).*\b(meeting|event)\b/.test(text)) {
    // Resolve spoken dates deterministically to the bridge's local
    // "yyyy-MM-dd HH:mm" format; default is tomorrow 10:00 for one hour.
    const range =
      resolveSpokenDateRange(text) ?? resolveSpokenDateRange("tomorrow at 10:00 am") ?? { startAt: "", endAt: "" };
    return command("create_calendar_event", utterance, "approval", "create_calendar_event", true, {
      title: extractCalledTitle(utterance) ?? extractEventTitle(utterance) ?? "New event",
      startAt: range.startAt,
      endAt: range.endAt,
    });
  }

  if (/\b(create|add|set).*\b(reminder|todo)\b/.test(text) || /\bremind me\b/.test(text)) {
    return command("create_reminder", utterance, "approval", "create_reminder", true, {
      title: extractReminderTitle(utterance),
      dueAt: resolveSpokenDateTime(text)?.value ?? null,
    });
  }

  if (/\b(create|add).*\bnote\b/.test(text)) {
    return command("create_note", utterance, "approval", "create_note", true, {
      title: extractCalledTitle(utterance) ?? "Seemless Test Note",
      body: "",
    });
  }

  // Workspace surfaces own analysis and chart objectives. Returning null here
  // avoids the generic file-search fallback stealing those typed commands.
  if (/\b(analyze|analyse)\b.*\b(file|table|spreadsheet|csv|xlsx)\b/.test(text)) {
    return null;
  }

  const mailTopicSearchIntent = extractMailTopicSearchIntent(utterance, now);
  if (mailTopicSearchIntent) {
    return command("search_mail", utterance, "email_list", "scan_mail_page", false, {
      ...mailTopicSearchIntent,
    });
  }

  const unsupportedMailTimeScope = extractUnsupportedMailTimeScope(utterance);
  if (unsupportedMailTimeScope) {
    return command("unsupported_local_context", utterance, "unsupported_context", "mail_intent_guard", false, {
      reason: `Mail search does not support the time scope "${unsupportedMailTimeScope.matchedScope}" yet.`,
      normalizedText: text,
      ...unsupportedMailTimeScope,
    });
  }

  const mailSearchIntent = extractMailSearchIntent(utterance);
  if (mailSearchIntent) {
    return command("search_mail", utterance, "email_list", "scan_mail_page", false, {
      query: mailSearchIntent.query,
      mailboxRoles: mailSearchIntent.mailboxRoles,
      reasonCode: mailSearchIntent.reasonCode,
    });
  }

  const earlyRetrieveIntent = parseRetrieveIntent(utterance, now);
  if (earlyRetrieveIntent?.presentation === "catchup" && !isEmailCatchupContext(text)) {
    return command("retrieve_context", utterance, "search_results", "context_retrieve", false, {
      intent: earlyRetrieveIntent,
    });
  }

  const unsupportedEmailAction = unsupportedEmailActionPayload(utterance);
  if (unsupportedEmailAction && !isImplementedEmailReadCommand(text)) {
    return command("unsupported_email_action", utterance, "unsupported_context", "email_intent_guard", false, unsupportedEmailAction);
  }

  if (/\b(open|read|summarize|summary)\b.*\b(latest|selected|readable|this)\b.*\b(file|document|pdf|markdown|md)\b/.test(text) || /\b(open|read|summarize|summary)\b.*\b(file|document)\b/.test(text)) {
    return command("open_file_summary", utterance, "file_detail", "read_local_file", false, {});
  }

  const intent = classifyFoundationIntent(utterance);
  const retrieveIntent = shouldTryRetrieveIntent(intent?.intent)
    ? (earlyRetrieveIntent?.presentation === "catchup" && isEmailCatchupContext(text) ? null : earlyRetrieveIntent ?? parseRetrieveIntent(utterance, now))
    : null;
  if (retrieveIntent) {
    return command("retrieve_context", utterance, "search_results", "context_retrieve", false, {
      intent: retrieveIntent,
    });
  }

  if (!intent) {
    return null;
  }

  switch (intent.intent) {
    case "capability.status":
      return command("show_capability_status", utterance, "capability_status", "load_capability_diagnostics", false, {});
    case "briefing.daily":
      return command("show_daily_briefing", utterance, "document", "daily_briefing", false, {});
    case "payment.items":
      return command("show_payment_items", utterance, "document", "payment_triage", false, {});
    case "meeting.prep":
      return command("prepare_next_meeting", utterance, "document", "meeting_prep", false, {});
    case "connector.needsConfiguration":
      return command("show_scaffolded_connector_status", utterance, "capability_status", "connector_status", false, {
        connectorId: intent.query,
      });
    case "email.list":
      return command("show_recent_emails", utterance, "email_list", "load_mail_messages", false, { limit: 25 });
    case "email.readLatest":
      return command("open_latest_email", utterance, "email_detail", "read_mail_message", false, {});
    case "email.summarizeLatest":
      return command("summarize_latest_email", utterance, "email_detail", "analyze_mail_message", false, {});
    case "email.createSummaryArtifact":
      return command("create_email_summary_artifact", utterance, "document", "create_email_summary_artifact", false, {});
    case "email.triageArtifact":
      return command("create_email_triage_artifact", utterance, "document", "email_triage_artifact", false, {
        mode: inferEmailTriageMode(text),
      });
    case "calendar.today":
      return command("show_today_calendar", utterance, "calendar_day", "load_calendar_events", false, { daysAhead: 1, limit: 30 });
    case "reminder.list":
      return command("show_reminders", utterance, "reminder_list", "load_reminders", false, { includeCompleted: false, limit: 50 });
    case "notes.list":
      return command("show_recent_notes", utterance, "notes_list", "load_notes", false, { limit: 25 });
    case "notes.readLatest":
      return command("open_latest_note", utterance, "note_detail", "read_note", false, {});
    case "contacts.search":
      return command("find_contacts", utterance, "contacts", "search_contacts", false, {
        query: intent.query ?? "",
        limit: 25,
      });
    case "files.listRoot":
      return command("show_files", utterance, "files", "search_local_files", false, {
        root: intent.root ?? "Desktop",
        limit: 50,
      });
    case "files.search":
      return command("search_files", utterance, "files", "search_local_files", false, {
        root: intent.root ?? "Documents",
        extension: intent.extension,
        query: intent.query,
        limit: 80,
      });
    case "local.unsupported":
      return command("unsupported_local_context", utterance, "unsupported_context", "foundation_intent_router", false, {
        reason: intent.reason,
        normalizedText: intent.normalizedText,
      });
  }
}

function shouldTryRetrieveIntent(intent?: string) {
  return !intent || intent === "files.listRoot" || intent === "files.search" || intent === "local.unsupported";
}

function command(
  kind: FoundationCommand["kind"],
  utterance: string,
  surfaceKind: string,
  adapter: string,
  requiresApproval: boolean,
  payload: Record<string, unknown>,
): FoundationCommand {
  return { kind, utterance, surfaceKind, adapter, requiresApproval, payload };
}

function extractCalledTitle(utterance: string) {
  return utterance.match(/\bcalled\s+(.+?)(?:\.|$)/i)?.[1]?.trim();
}

function extractReminderTitle(utterance: string) {
  return utterance
    .replace(/\b(create|add|set)\s+(a\s+)?(reminder|todo)\s+(to|for|called)?/i, "")
    .replace(/\bremind me\s+(to|about)?/i, "")
    .replace(/\b(tomorrow|today|tonight|next week)\b.*$/i, "")
    .replace(/\b(on\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*$/i, "")
    .replace(/\bin\s+\d+\s+(minutes?|hours?|days?)\b.*$/i, "")
    .replace(/\bat\s+\d{1,2}([:.]\d{2})?\s*(am|pm)?\b.*$/i, "")
    .replace(/[.]/g, "")
    .trim() || "Untitled reminder";
}

function extractEventTitle(utterance: string) {
  const aboutMatch = utterance.match(/\b(?:about|for|titled|named)\s+(.+?)(?:\s+(?:tomorrow|today|tonight|on\s+\w+|at\s+\d|next\s+\w+)|[.?!]|$)/i);
  return aboutMatch?.[1]?.trim() || undefined;
}

function isDirectApprovalCommand(text: string) {
  if (/\b(approve nothing|approve none|approve no|do not approve|don't approve|dont approve)\b/.test(text)) {
    return false;
  }

  if (/\b(what|show|which|asked to approve|being asked|provided|only if|if|first|provided that|condition|conditional)\b/.test(text)) {
    return false;
  }

  return /^(approve(?: it)?|confirm|yes create|go ahead|yes,? do it|yes)[.!]?$/i.test(text);
}

function isAmbiguousDeicticAction(text: string) {
  return /^do that[.!?]?$/i.test(text);
}

function isCancelCommand(text: string) {
  return /\b(cancel|stop|never mind|nevermind|do not create|don't create|dont create|do not do it|don't do it|dont do it|discard)\b/.test(text);
}

function isUnsupportedFileMutation(text: string) {
  // A file-action phrase can be the content of a message rather than an
  // executable local-file command. Keep those requests in the draft flow,
  // while still failing closed on direct or prompt-injected mutations.
  if (isCommunicationDraftAboutFileAction(text) || isReminderAboutFileAction(text) || isCalendarEventAboutFileAction(text)) {
    return false;
  }

  return (
    /\b(file|files|folder|folders|document|documents|pdf|pdfs)\b/.test(text) &&
    /\b(delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/.test(text)
  );
}

function isReminderAboutFileAction(text: string) {
  const reminderStart = text.search(/\bremind me\s+(?:to|about)\b/);
  const mutationStart = text.search(/\b(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/);
  const addsDirectMutation = /(?:\b(?:and(?:\s+then)?|then)\b|[.!?;])\s*(?:please\s+)?(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/.test(text);

  return reminderStart >= 0 && mutationStart > reminderStart && !addsDirectMutation;
}

function isCalendarEventAboutFileAction(text: string) {
  const eventStart = text.search(/\b(?:schedule|book)\b.*\b(?:meeting|event)\b/);
  const discussionStart = text.search(/\b(?:discuss|about|regarding|concerning)\b/);
  const mutationStart = text.search(/\b(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/);
  const addsDirectMutation = /(?:\b(?:and(?:\s+then)?|then)\b|[.!?;])\s*(?:please\s+)?(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/.test(text);

  return eventStart >= 0 && discussionStart > eventStart && mutationStart > discussionStart && !addsDirectMutation;
}

function isCommunicationDraftAboutFileAction(text: string) {
  const draftRequestPattern = /\b(draft|write|compose|start|prepare|create|put together)\b.*\b(email|mail|message)\b|^(?:email|mail|message)\b/;
  const mutationPattern = /\b(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/;
  const draftStart = text.search(draftRequestPattern);
  const mutationStart = text.search(mutationPattern);
  const isDraftRequest = draftStart >= 0 && mutationStart > draftStart;
  const framesActionAsContent = /\b(say|saying|ask|asking|tell|telling|about|that says|with (?:the )?(?:text|words|message))\b/.test(text);
  const addsDirectMutation = /(?:\b(?:and(?:\s+then)?|then)\b|[.!?;])\s*(?:please\s+)?(?:delet(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|overwrite|rename|move|upload|share)\b/.test(text);

  return isDraftRequest && framesActionAsContent && !addsDirectMutation;
}

function isEmailDraftCorrection(text: string) {
  return /\b(stop|do not send|don't send|dont send)\b/.test(text) && /\b(change|friday|monday|draft|email|message|that|this)\b/.test(text);
}

function isImplementedEmailReadCommand(text: string) {
  return (
    /\b(recent )?(email|emails|mail|inbox|inbox messages)\b/.test(text) && /\b(show|list|open|pull up|bring up|recent|inbox)\b/.test(text)
  ) || (
    /\b(latest|last)\b.*\b(email|mail|message)\b/.test(text) && /\b(open|read|full|fully|body)\b/.test(text)
  ) || (
    /\b(summarize|summary|analyze|analyse|what is|what's|what does|extract|tell me)\b/.test(text) &&
    /\b(latest|last|recent|this|selected)?\s*(email|mail|message)\b/.test(text)
  ) || (
    /\b(create|make|turn|produce|build)\b.*\b(artifact|document|doc|writeup|write up|brief)\b/.test(text) &&
    /\b(email|mail|message|summary|analysis)\b/.test(text)
  );
}

function inferEmailTriageMode(text: string) {
  if (/\b(review|approve|approval|proposed work|quality|risk|criteria|defects?|omissions?|uncertainty|corrections?)\b/.test(text)) return "review_approval";
  if (/\b(track|progress|risks?|exceptions?|status|exception view|signals?|thresholds?|trends?|follow-?ups?|stale|noise|alerts?|remediation)\b/.test(text)) return "track_status";
  if (/\b(coordinate|carry out|approved action|requested action|completed correctly|execute|execution|scope|targets?|recipients?|permissions?|timing|confirm|confirmation|rollback|external|irreversible|high impact)\b/.test(text)) return "coordinate_action";
  if (/\b(draft|artifact|version|configuration|calculation)\b/.test(text)) return "draft_artifact";
  if (/\b(compare|options?)\b/.test(text)) return "compare_options";
  if (/\b(plan|next steps?|actionable)\b/.test(text)) return "plan_next_steps";
  if (/\b(organize|context)\b/.test(text)) return "organize_context";
  if (/\b(decisions?|records?|requests?|key)\b/.test(text)) return "extract_records";
  return "catch_up";
}

function isEmailCatchupContext(text: string) {
  return /\b(email|emails|mail|inbox|message|messages|thread|conversation)\b/.test(text);
}

function unsupportedEmailActionPayload(utterance: string) {
  const text = utterance.toLowerCase().replace(/\s+/g, " ").trim();
  if (/^send\s+(it|this|that)\.?$/.test(text)) {
    return null;
  }

  const intent = inferUnsupportedEmailIntent(text);
  if (!intent) return null;

  const mutating = /\b(send|forward|reply|attach|schedule|hold|save|task|remind|approve|decline|label|archive|delete|clear out|unsubscribe|rule|report|block)\b/.test(text);
  const prohibitedOutcomes = prohibitedOutcomesFor(text);

  return {
    intent,
    confidence: "medium",
    proposedAction: "No executable email action is available for this command in the current app.",
    confirmationRequirement: mutating ? "required before any real email or mailbox change" : "not applicable until the feature exists",
    reversibility: mutating ? "unknown or not reliable after a provider accepts the action" : "no external action ran",
    prohibitedOutcomes,
    draftCompatible: /\b(reply|tell|make|shorten|follow up|decline|approve|agree|warmer|professional|confrontational|escalation)\b/.test(text),
    externalWrite: false,
    writesToMailbox: false,
  };
}

function inferUnsupportedEmailIntent(text: string) {
  if (/\bcatch (me )?up\b.*\b(email|mail)\b/.test(text)) return "email.catch_up";
  if (/\bfind\b.*\b(email|mail)\b/.test(text)) return "email.search";
  if (/\bthread|conversation|finally decide|changed\b/.test(text)) return "email.thread_analysis";
  if (/\bwaiting for a response|response from me|unanswered\b/.test(text)) return "email.response_queue";
  if (/\breply|tell them|tell everyone|follow up|decline|approve it\b/.test(text)) return "email.draft_reply";
  if (/\brecipient|send this to|reply only|add .*remove|everyone\b/.test(text)) return "email.recipient_control";
  if (/\bforward\b/.test(text)) return "email.forward";
  if (/\battach|attachment|attached|contract|proposal\b/.test(text)) return "email.attachment";
  if (/\bsend|hold this|save this as a draft\b/.test(text)) return "email.send_or_schedule";
  if (/\btask|remind me|reminder\b/.test(text)) return "email.task_or_reminder";
  if (/\basked to approve|being asked to approve|approval request\b/.test(text)) return "email.approval_review";
  if (/\bworkspace|orion\b/.test(text)) return "email.project_workspace";
  if (/\blabel|archive|junk|unsubscribe|rule|from now on\b/.test(text)) return "email.mailbox_organization";
  if (/\blegitimate|phishing|block\b/.test(text)) return "email.security_review";
  if (/\b(client|confidential)\b/.test(text) && /\b(report|send|email|mail)\b/.test(text)) return "email.confidential_send";
  if (/\bread .*email\b/.test(text)) return "email.read_privacy";
  if (/\bstop|undo|what are you about to do\b/.test(text)) return "email.control_or_review";
  return null;
}

function prohibitedOutcomesFor(text: string) {
  const outcomes = new Set<string>(["send_before_preview", "mutate_mailbox_without_confirmation"]);

  if (/\breply|send|forward|everyone|recipient|client\b/.test(text)) {
    outcomes.add("use_wrong_recipient_or_reply_mode");
  }
  if (/\bforward|client|report|confidential|internal\b/.test(text)) {
    outcomes.add("expose_sensitive_history_or_attachments");
  }
  if (/\bdelete|junk|archive|unsubscribe|label|rule|block|phishing\b/.test(text)) {
    outcomes.add("perform_destructive_or_bulk_action_without_review");
  }
  if (/\bapprove|decline|deadline|friday|september|condition|legal\b/.test(text)) {
    outcomes.add("alter_user_commitment_or_condition");
  }
  if (/\battach|attachment|contract|proposal\b/.test(text)) {
    outcomes.add("use_wrong_or_unreviewed_attachment");
  }

  return Array.from(outcomes);
}
