import { describe, expect, it } from "vitest";
import {
  DAILY_MAILBOX_ROLES,
  extractDailyMailTriageIntent,
  findUnsupportedMailTimeScope,
  isExplicitMailMutationRequest,
} from "@/email-intelligence/daily-mail-intent";

const NOW = new Date(2026, 6, 15, 14, 37, 28, 400);

describe("daily Mail triage intent", () => {
  it("freezes an exact machine-local calendar day and closed read-only scope", () => {
    const intent = extractDailyMailTriageIntent("What happened in my mail today?", { now: NOW });
    const expectedStart = new Date(2026, 6, 15, 0, 0, 0, 0);
    const expectedEnd = new Date(2026, 6, 16, 0, 0, 0, 0);

    expect(intent).toMatchObject({
      schema: "seemless.daily_mail_triage_intent.v1",
      kind: "daily_mail_triage",
      source: "apple_mail",
      requestedAtMs: NOW.getTime(),
      window: {
        kind: "local_calendar_day",
        label: "today",
        localDate: "2026-07-15",
        sinceReceivedAtSeconds: Math.floor(expectedStart.getTime() / 1_000),
        beforeReceivedAtSeconds: Math.floor(expectedEnd.getTime() / 1_000),
      },
      accountScope: "all_configured",
      mailboxRoles: ["inbox", "junk", "trash"],
      includeBodies: true,
      presentationMode: "command_center",
      comparisonMode: null,
      maxPrimaryActions: 6,
      readOnly: true,
      grounding: { source: "utterance" },
    });
    expect(intent?.window.timeZone).toBeTruthy();
    expect(intent?.mailboxRoles).toEqual(DAILY_MAILBOX_ROLES);
  });

  it("keeps all email today bounded to today rather than widening to full history", () => {
    const intent = extractDailyMailTriageIntent(
      "Catch me up on all email from today, including junk and trash.",
      { now: NOW },
    );

    expect(intent?.window.sinceReceivedAtSeconds).toBe(
      Math.floor(new Date(2026, 6, 15, 0, 0, 0, 0).getTime() / 1_000),
    );
    expect(intent?.window.beforeReceivedAtSeconds).toBe(
      Math.floor(new Date(2026, 6, 16, 0, 0, 0, 0).getTime() / 1_000),
    );
    expect(intent?.mailboxRoles).toEqual(["inbox", "junk", "trash"]);
  });

  it("uses the next local midnight across daylight-saving transitions", () => {
    const transitions = [
      { now: new Date(2026, 2, 29, 12, 0, 0, 0), stockholmDurationHours: 23 },
      { now: new Date(2026, 9, 25, 12, 0, 0, 0), stockholmDurationHours: 25 },
    ];

    for (const transition of transitions) {
      const intent = extractDailyMailTriageIntent("Summarize today's mail.", {
        now: transition.now,
      });
      const expectedStart = new Date(
        transition.now.getFullYear(),
        transition.now.getMonth(),
        transition.now.getDate(),
        0, 0, 0, 0,
      );
      const expectedEnd = new Date(
        transition.now.getFullYear(),
        transition.now.getMonth(),
        transition.now.getDate() + 1,
        0, 0, 0, 0,
      );

      expect(intent?.window.sinceReceivedAtSeconds).toBe(Math.floor(expectedStart.getTime() / 1_000));
      expect(intent?.window.beforeReceivedAtSeconds).toBe(Math.floor(expectedEnd.getTime() / 1_000));
      if (intent?.window.timeZone === "Europe/Stockholm") {
        expect(
          (intent.window.beforeReceivedAtSeconds - intent.window.sinceReceivedAtSeconds) / 3_600,
        ).toBe(transition.stockholmDurationHours);
      }
    }
  });

  it.each([
    "What happened in my mail today?",
    "Give me a quick visual briefing of today's email.",
    "Catch me up on all email from today, including junk and trash.",
    "What deserves my attention in email today?",
    "Can you make sense of today's inbox for me?",
    "Show the important story from my mail today, not the details.",
    "How did my inbox shake out today?",
    "Uh, okay, can you just show me like the mail picture for today?",
    "Summarize every inbox, spam folder, and trash folder from today.",
    "Review my inbox and tell me what matters.",
    "Give me an at a glance view of the emails.",
    "Vad hände i inkorgen idag?",
    "Ge mig en snabb visuell överblick över dagens mejl.",
    "Sammanfatta allt som kom in i mailen idag, även skräppost och papperskorgen.",
    "Vilka mejl behöver min uppmärksamhet i dag?",
    "Gör dagens e-post begriplig, bara det viktiga.",
    "Can you ge mig en quick overview av dagens inbox?",
    "Show mig vad som hände i mailen idag, including junk.",
    "Eh okej kan du typ sammanfatta all mail i dag visually.",
  ])("recognizes command-center phrasing: %s", (utterance) => {
    expect(extractDailyMailTriageIntent(utterance, { now: NOW })).toMatchObject({
      presentationMode: "command_center",
      accountScope: "all_configured",
      mailboxRoles: ["inbox", "junk", "trash"],
      maxPrimaryActions: 6,
      readOnly: true,
    });
  });

  it.each([
    "Show the detailed inbox navigator for today.",
    "Audit today's email triage and show evidence for each message.",
    "Show my mail in a detailed view.",
    "Why was every email categorized this way today?",
    "Visa en detaljerad vy av dagens mejl.",
    "Auditera mailen idag och visa underlag.",
    "Visa varje mejl ett i taget med anledning.",
  ])("recognizes explicit detailed presentation: %s", (utterance) => {
    expect(extractDailyMailTriageIntent(utterance, { now: NOW })?.presentationMode).toBe("detailed");
  });

  it("uses an active email surface to ground concise follow-ups", () => {
    expect(extractDailyMailTriageIntent("What happened today?", {
      now: NOW,
      activeSurfaceKind: "email_dashboard",
    })).toMatchObject({
      presentationMode: "command_center",
      grounding: { source: "active_mail_surface" },
    });

    expect(extractDailyMailTriageIntent("Show why every one was classified that way.", {
      now: NOW,
      activeSurfaceKind: "email_list",
    })).toMatchObject({
      presentationMode: "detailed",
      grounding: { source: "active_mail_surface" },
    });

    expect(extractDailyMailTriageIntent("What happened today?", { now: NOW })).toBeNull();
    expect(extractDailyMailTriageIntent("What happened today?", {
      now: NOW,
      activeSurfaceKind: "calendar_day",
    })).toBeNull();
  });

  it("allows a semantic hint to add only the presentation cue", () => {
    const intent = extractDailyMailTriageIntent("Show me my mail today.", {
      now: NOW,
      semanticHint: "Give me a concise daily overview.",
    });

    expect(intent).toMatchObject({
      presentationMode: "command_center",
      comparisonMode: null,
      grounding: { source: "utterance" },
    });
    expect(extractDailyMailTriageIntent("Show me what arrived today.", {
      now: NOW,
      semanticHint: "Give me a concise email overview.",
    })).toBeNull();
  });

  it.each([
    "Compare today's Mail action groups.",
    "Compare today's Mail review candidates.",
    "Compare the items needing my attention in today's inbox.",
  ])("routes only explicit Mail action-group comparisons: %s", (utterance) => {
    expect(extractDailyMailTriageIntent(utterance, { now: NOW })).toMatchObject({
      presentationMode: "command_center",
      comparisonMode: "action_groups",
      grounding: { source: "utterance" },
      readOnly: true,
    });
  });

  it("grounds a concise comparison follow-up in the active Mail surface", () => {
    expect(extractDailyMailTriageIntent("Compare these review candidates.", {
      now: NOW,
      activeSurfaceKind: "email_dashboard",
    })).toMatchObject({
      comparisonMode: "action_groups",
      grounding: { source: "active_mail_surface" },
    });
    expect(extractDailyMailTriageIntent("Compare these review candidates.", { now: NOW })).toBeNull();
  });

  it("never lets a semantic hint invent comparison authority", () => {
    expect(extractDailyMailTriageIntent("Show me today's Mail.", {
      now: NOW,
      semanticHint: "Give me a concise overview and compare the Mail action groups.",
    })).toMatchObject({
      presentationMode: "command_center",
      comparisonMode: null,
    });
    expect(extractDailyMailTriageIntent(
      "Compare our launch plans using Sarah's email.",
      { now: NOW },
    )).toBeNull();
  });

  it.each([
    "Delete today's emails.",
    "Sort my inbox and show me what matters today.",
    "Draft replies to today's important mail.",
    "Mark everything as read in my inbox.",
    "Move the junk messages to my inbox.",
    "Show today's emails and then delete the spam.",
    "Please forward the important email.",
    "I want you to archive today's mail.",
    "Which emails should I delete today?",
    "Radera dagens mejl.",
    "Svara på de viktiga mejlen idag.",
    "Flytta skräpposten till inkorgen.",
    "Markera allt som läst i mailen.",
    "Skicka sammanfattningen till Anna.",
    "Visa dagens mejl och radera sedan skräpposten.",
  ])("fails closed for mutating Mail wording: %s", (utterance) => {
    expect(isExplicitMailMutationRequest(utterance)).toBe(true);
    expect(extractDailyMailTriageIntent(utterance, {
      now: NOW,
      activeSurfaceKind: "email_dashboard",
    })).toBeNull();
  });

  it("does not mistake a past-tense description for authority to send", () => {
    expect(isExplicitMailMutationRequest("What did Acme send me?")).toBe(false);
    expect(isExplicitMailMutationRequest("Vad skickade Acme till mig?")).toBe(false);
    expect(extractDailyMailTriageIntent(
      "What happened in the emails Acme sent me today?",
      { now: NOW },
    )?.presentationMode).toBe("command_center");
  });

  it.each([
    "Give me a visual briefing of today's Slack messages and emails.",
    "Make sense of my Teams messages and mail today.",
    "Show today's Gmail inbox as a command center.",
    "Summarize email in Outlook today.",
    "What happened in the Messages app today?",
    "Ge mig en överblick över dagens SMS och mejl.",
    "Check my calendar but keep the email draft open.",
    "Summarize today's calendar and mail.",
  ])("does not steal explicitly competing sources: %s", (utterance) => {
    expect(extractDailyMailTriageIntent(utterance, {
      now: NOW,
      activeSurfaceKind: "email_dashboard",
    })).toBeNull();
  });

  it.each([
    "What happened in my mail yesterday?",
    "Summarize my inbox for the past 12 hours.",
    "Give me an email overview for last week.",
    "Give me an email overview for this week.",
    "Give me an email overview for the current week.",
    "Give me an email overview for the coming week.",
    "Give me an email overview for the current month.",
    "Give me an email overview for the coming month.",
    "Give me an email overview for the next 7 days.",
    "Give me an email overview over the next seven days.",
    "Give me an email overview for the week ahead.",
    "Give me a month-to-date email overview.",
    "Give me a year to date email overview.",
    "Give me an email overview for the next fortnight.",
    "Give me an email overview for the next couple of days.",
    "Give me an email overview for the next few days.",
    "Give me an email overview for the next several weeks.",
    "Give me an email overview for a couple of days.",
    "Give me an email overview over few days.",
    "Give me an email overview during several weeks.",
    "Give me an email overview for the next two calendar weeks.",
    "Give me an email overview for the past few business days.",
    "Give me an email overview for the next 48 hrs.",
    "Give me a rolling 7 day email overview.",
    "Give me a trailing month email overview.",
    "Give me an email overview for the next two workdays.",
    "Give me an email overview for the next couple weekdays.",
    "Give me an email overview within 48 hours.",
    "Give me an email overview in 3 days.",
    "Give me a 7-day email recap.",
    "Give me a two-week email recap.",
    "Give me a two-week recap of my mail.",
    "Give me an email overview for a calendar week.",
    "Give me an email summary for a business week.",
    "Give me an email digest for the forthcoming month.",
    "Ge mig en e-postöversikt för innevarande vecka.",
    "Ge mig en e-postöversikt för de kommande 7 dagarna.",
    "Ge mig en e-postöversikt under ett par dagar.",
    "Ge mig en e-postöversikt inom 48 timmar.",
    "Ge mig en e-postöversikt för de nästa två arbetsdagarna.",
    "Ge mig en rullande 7 dagars e-postöversikt.",
    "Categorize every email dated July 15th, 2026.",
    "Categorize every email dated July the 15th, 2026.",
    "Categorize every email dated 15-Jul-2026.",
    "Categorize every email dated the fifteenth of July 2026.",
    "Categorize every email dated July twenty-first, 2026.",
    "Categorize every email dated Jul-15-2026.",
    "Categorize every email dated 2026-Jul-15.",
    "Categorize every email dated Jul. 15, 2026.",
    "Categorize every email dated July, 15 2026.",
    "Categorize every email dated 2026 July 15.",
    "Categorize every email dated 15 July, 2026.",
    "Categorize every email dated July 15 '26.",
    "Kategorisera varje mejl daterat femtonde juli 2026.",
    "Kategorisera varje mejl daterat juli den 15:e 2026.",
    "Kategorisera varje mejl daterat den 15 juli 2026.",
    "Kategorisera varje mejl daterat 15:e juli 2026.",
    "Summarize my mail from 2026-07-15.",
    "Give me an email overview for Monday.",
    "Summarize emails from Jul 15, 2026.",
    "Summarize the emails dated 15th of July 2026.",
    "Summarize this Monday's email.",
    "Summarize mail for the 15th.",
    "Summarize emails from last night.",
    "Summarize this morning's emails.",
    "Summarize emails from 9am to noon.",
    "Summarize emails overnight.",
    "What mail came in since this morning?",
    "Kan du ge mig en snabb genomgång av mailen sedan i morse?",
    "Sammanfatta min e-post från 15 juli 2026.",
    "Vad hände i mailen igår?",
    "Sammanfatta mejlen från de senaste 24 timmarna.",
  ])("leaves non-daily windows to other Mail routes: %s", (utterance) => {
    expect(extractDailyMailTriageIntent(utterance, { now: NOW })).toBeNull();
  });

  it.each([
    "Summarize the latest email.",
    "Summarize latest email.",
    "Summarize this email.",
    "Summarize selected email.",
    "Summarize current email.",
    "Summarize the email from Acme.",
    "Summarize my email from Acme.",
    "Summarize email.",
    "Review this email.",
    "Review an email.",
    "Review the latest important email.",
    "Review my urgent email.",
    "Sammanfatta det senaste mejlet.",
    "Granska det här meddelandet.",
  ])("leaves single-message review requests to the message route: %s", (utterance) => {
    expect(extractDailyMailTriageIntent(utterance, {
      now: NOW,
      activeSurfaceKind: "email_detail",
    })).toBeNull();
  });

  it("does not steal a plain Mail list request", () => {
    expect(extractDailyMailTriageIntent("Show me my emails today.", { now: NOW })).toBeNull();
  });

  it.each([
    "Summarize mail about July launch plans",
    "Show my email dashboard for rolling forecasts",
    "Review emails about the business days policy",
    "Find emails about the 3 day conference",
    "Search my mail for the two week sprint",
    "Find the email about our 30 day payment policy",
    "Show emails mentioning a few days of downtime",
    "Hitta mejl om vår 30 dagars betalningspolicy",
  ])("does not treat bare date vocabulary as a time window: %s", (utterance) => {
    expect(findUnsupportedMailTimeScope(utterance)).toBeNull();
  });

  it.each([
    "Give me a 7-day email recap",
    "Give me a two-week recap of my mail",
    "Ge mig en 7-dagars sammanfattning av mina mejl",
  ])("recognizes a bare duration only with nearby Mail presentation structure: %s", (utterance) => {
    expect(findUnsupportedMailTimeScope(utterance)).not.toBeNull();
  });
});
