import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MailScanMessageV1 } from "@/types/context";
import type { ClassifyMailTopicsRequestV1 } from "@/types/model-intent";

const mocks = vi.hoisted(() => ({
  fetchMailBodies: vi.fn(),
  classifyMailTopicsLocal: vi.fn(),
}));

vi.mock("@/lib/context-api", () => ({ fetchMailBodies: mocks.fetchMailBodies }));
vi.mock("@/lib/model-intent-api", () => ({
  classifyMailTopicsLocal: mocks.classifyMailTopicsLocal,
}));

import { prelabelJobSearchMessage, runMailTopicSearch } from "@/local-context/mail-topic-search";

function message(rowId: number, subject: string, sender = "person@example.test"): MailScanMessageV1 {
  const id = `mail-sqlite-row-${rowId}`;
  return {
    id,
    threadId: id,
    threadIdentityStatus: "stable",
    accountId: "local-apple-mail",
    accountIdentityStatus: "stable",
    mailboxId: "mailbox-inbox",
    mailboxLabel: "Inbox",
    mailboxRole: "inbox",
    subject,
    sender,
    receivedAt: "2026-07-11T10:00:00Z",
    receivedAtSeconds: 1_752_227_200 + rowId,
    isRead: false,
    body: null,
    bodyStatus: "not_requested",
    bodyErrorCode: null,
  };
}

describe("Mail topic search orchestration", () => {
  beforeEach(() => {
    mocks.fetchMailBodies.mockReset();
    mocks.classifyMailTopicsLocal.mockReset();
  });

  it("keeps high-precision application subjects visible without needing a model", async () => {
    const applicationUpdate = message(1, "Update on your job application");
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: applicationUpdate.id,
        body: "Here is a general status update about your application.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });
    const outcome = await runMailTopicSearch({
      topic: "job_search",
      messages: [applicationUpdate],
    });

    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]).toMatchObject({
      category: "follow_up",
      confidenceBand: "high",
      source: "deterministic",
    });
    expect(outcome.modelStatus).toBe("not_needed");
    expect(mocks.fetchMailBodies).toHaveBeenCalledWith({ messageIds: [applicationUpdate.id] });
    expect(mocks.classifyMailTopicsLocal).not.toHaveBeenCalled();
  });

  it("does not prelabel a generic non-employment application subject", () => {
    expect(prelabelJobSearchMessage(message(
      9,
      "Your application has been received",
      "housing@example.test",
    ))).toBeNull();
  });

  it("does not trust a generic career mailbox without job-specific evidence", () => {
    expect(prelabelJobSearchMessage(message(
      21,
      "Your application has been received",
      "career@university.example.test",
    ))).toBeNull();
  });

  it("prelabels candidacy mail from a trusted recruiter sender", () => {
    expect(prelabelJobSearchMessage(message(
      10,
      "Your candidacy",
      "recruiter@agency.test",
    ))).toMatchObject({ source: "deterministic", confidenceBand: "high" });
  });

  it.each([
    ["Bekräftelse på ditt godkännande till ToFindOut", "noreply@tofindout.se"],
    ["Verifieringskod", "noreply@tofindout.se"],
    ["Information om bakgrundskontroll beställd av Advania Sverige AB via ToFindOut.", "noreply@tofindout.se"],
  ])("keeps trusted recruitment-screening activity visible: %s", (subject, sender) => {
    expect(prelabelJobSearchMessage(message(11, subject, sender))).toMatchObject({
      category: "assessment",
      confidenceBand: "high",
      source: "deterministic",
    });
  });

  it.each([
    ["Your verification code", "security@bank.example.test"],
    ["Summer product newsletter", "noreply@tofindout.se"],
    ["Your reference number", "orders@shop.example.test"],
  ])("does not broaden screening signals to unrelated mail: %s", (subject, sender) => {
    expect(prelabelJobSearchMessage(message(16, subject, sender))).toBeNull();
  });

  it("keeps an actionable declined-reference notice visible as follow-up work", () => {
    expect(prelabelJobSearchMessage(message(
      12,
      "Your reference has declined (Via Refensa)",
      "noreply@refensa.se",
    ))).toMatchObject({
      category: "follow_up",
      confidenceBand: "high",
      source: "deterministic",
    });
  });

  it("uses a trusted application preview to label a rejection accurately", () => {
    const applicationUpdate = message(
      13,
      "OpsMill Application Update",
      "no-reply@ashbyhq.com",
    );
    applicationUpdate.preview = "After reviewing your application, we will not be moving forward with your candidacy.";

    expect(prelabelJobSearchMessage(applicationUpdate)).toMatchObject({
      category: "rejection",
      confidenceBand: "high",
      source: "deterministic",
    });
  });

  it.each([
    [
      "Reminder: Your application for Azure Cloud Engineer [Ref: 123]",
      "no-reply@vendor.example.test",
      "We have not received your response about the position. Complete the form before your application is automatically closed.",
      "follow_up",
    ],
    [
      "Deine Bewerbung als AI Product Engineer / Forward Deployed Engineer (m/w/d)",
      "jobs@company.example.test",
      "Vielen Dank für Deine Bewerbung. Leider konnten wir Deine Bewerbung nicht weiter berücksichtigen.",
      "rejection",
    ],
    [
      "Thank you for your interest in the position as Data engineer here at Jobylon",
      "reply@msg.jobylon.com",
      "We have reviewed your application and have decided not to move forwards.",
      "rejection",
    ],
    [
      "GDPR Article 15 / Article 22 request - recruitment applications - Example AG",
      "legal@example.test",
      "We acknowledge receipt of your information request about your recruitment applications.",
      "follow_up",
    ],
    [
      "Återkoppling på din ansökan",
      "person@example.test",
      "Vi har gått vidare med andra kandidater för tjänsten.",
      "rejection",
    ],
    [
      "Your open application to Example Energy",
      "noreply@msg.jobylon.com",
      "We do not currently have a position that matches, but we will keep your application for future possibilities.",
      "rejection",
    ],
    [
      "Thanks for applying to Example Retail — here’s what’s next",
      "notification@career.hmgroup.com",
      "We’ve received your application for the Business Analyst role.",
      "application_receipt",
    ],
    [
      "GDPR Article 15 / Article 22 request - recruitment process - Example GmbH",
      "privacy@example.test",
      "We processed your application and can provide the requested recruitment records.",
      "follow_up",
    ],
    [
      "Complete the application for Tech & AI Solutions Lead",
      "no-reply@example.teamtailor-mail.com",
      "Just one step left to complete your application. Verify your email address.",
      "follow_up",
    ],
    [
      "Slutför ansökan till IT Operations Manager",
      "no-reply@example.teamtailor-mail.com",
      "Det är bara ett steg kvar för att slutföra ansökan. Verifiera din e-postadress.",
      "follow_up",
    ],
    [
      "Your application as Senior Full Stack Product Engineer at Example",
      "career@example.test",
      "Before we proceed, would you be open to relocating closer to our office?",
      "follow_up",
    ],
    [
      "Thank you for your application!",
      "noreply@msg.jobylon.com",
      "We have received your application for the Delivery Partnerships Lead role.",
      "application_receipt",
    ],
    [
      "Tack för din ansökan",
      "falck@mail.onecruiter.com",
      "Vi har mottagit din ansökan och återkommer efter vår granskning.",
      "application_receipt",
    ],
    [
      "Slutför ansökan till Group ICT Incident Manager till Svea Bank",
      "no-reply@sveabank.teamtailor-mail.com",
      "Det är bara ett steg kvar för att slutföra ansökan. Verifiera din e-postadress.",
      "follow_up",
    ],
  ])("keeps an explicit real-world application outcome visible: %s", (
    subject,
    sender,
    preview,
    category,
  ) => {
    const applicationMessage = message(17, subject, sender);
    applicationMessage.preview = preview;

    expect(prelabelJobSearchMessage(applicationMessage)).toMatchObject({
      category,
      confidenceBand: "high",
      source: "deterministic",
    });
  });

  it.each([
    ["Your open application", "admissions@university.example.test", "Your school application remains open."],
    ["Deine Bewerbung", "housing@example.test", "Wir bearbeiten deinen Wohnungsantrag."],
    ["Återkoppling på din ansökan", "housing@example.test", "Din bostadsansökan står kvar i kön."],
    ["GDPR Article 15 request - applications", "legal@example.test", "We received your general data request."],
  ])("does not broaden multilingual application wording without hiring evidence: %s", (
    subject,
    sender,
    preview,
  ) => {
    const unrelatedApplication = message(18, subject, sender);
    unrelatedApplication.preview = preview;

    expect(prelabelJobSearchMessage(unrelatedApplication)).toBeNull();
  });

  it.each([
    ["Status för tjänsten i e-tjänsteportalen", "service@example.test"],
    ["Uppdatering om rollen som administratör i systemet", "access@example.test"],
  ])("does not treat Swedish service or access roles as hiring activity: %s", (subject, sender) => {
    expect(prelabelJobSearchMessage(message(22, subject, sender))).toBeNull();
  });

  it("does not prelabel quoted application language in a Fathom meeting artifact", () => {
    const recap = message(
      23,
      "Recap of your meeting with example.com",
      "Fathom <no-reply@fathom.video>",
    );
    recap.preview = "The product demo showed how your application and hiring team workflows are represented.";

    expect(prelabelJobSearchMessage(recap)).toBeNull();
  });

  it("refines an opaque ATS application-status subject from its bounded body", async () => {
    const applicationStatus = message(
      14,
      "Your Application Status for the Position of Customer Relations Specialist",
      "tasha.m.smutney@mail.manatal.com",
    );
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: applicationStatus.id,
        body: "Unfortunately this opportunity is not available to you.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [applicationStatus] });

    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]).toMatchObject({
      category: "rejection",
      source: "deterministic",
    });
    expect(outcome.bodiesRequestedCount).toBe(1);
    expect(mocks.classifyMailTopicsLocal).not.toHaveBeenCalled();
  });

  it("recognizes an application-linked meeting invitation from the Mail preview", () => {
    const invitation = message(
      15,
      "Invitation to Schedule Meeting",
      "hope.accardi.balzano@mail.manatal.com",
    );
    invitation.preview = "Thank you for applying. You have been invited to attend our live online meeting.";

    expect(prelabelJobSearchMessage(invitation)).toMatchObject({
      category: "interview_invite",
      source: "deterministic",
    });
  });

  it("uses bounded local body evidence to recover a semantic recruiter message", async () => {
    const candidate = message(2, "A quick question", "talent@example.test");
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: candidate.id,
        body: "We reviewed your candidacy and would like to schedule a conversation.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });
    mocks.classifyMailTopicsLocal.mockResolvedValue({
      schema: "seemless.mail_topic_relevance.v1",
      status: "used",
      provider: "ollama",
      model: "qwen3.5:27b",
      classifications: [{
        threadId: candidate.threadId,
        relevance: "relevant",
        category: "scheduling",
        reason: "The body asks to schedule a hiring conversation.",
        evidenceRefs: [`${candidate.threadId}:body`],
        confidenceBand: "high",
        uncertaintyReasons: [],
        guarded: false,
      }],
      warnings: [],
      latencyMs: 1200,
      calibratedConfidenceAvailable: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [candidate] });

    expect(mocks.fetchMailBodies).toHaveBeenCalledWith({ messageIds: [candidate.id] });
    expect(mocks.classifyMailTopicsLocal.mock.calls[0]?.[0].items[0].segments).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "body" })]),
    );
    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]).toMatchObject({ category: "scheduling", source: "model" });
    expect(outcome.modelStatus).toBe("used");
    expect(outcome.needsReview).toHaveLength(0);
  });

  it("rejects a model false positive for an internal hiring-product meeting recap", async () => {
    const recap = message(
      19,
      "Recap of your meeting with example.com",
      "no-reply@fathom.video",
    );
    recap.preview = "The demo showed how your application appears to the hiring team.";
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: recap.id,
        body: "Meeting purpose: Demo the internal Candidate Tracker application to the sales team. The product automates the hiring workflow and public application URLs.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });
    mocks.classifyMailTopicsLocal.mockResolvedValue({
      schema: "seemless.mail_topic_relevance.v1",
      status: "used",
      provider: "ollama",
      model: "seemless-email-assessor:qwen3-4b-alignment-bf16",
      classifications: [{
        threadId: recap.threadId,
        relevance: "relevant",
        category: "other_job_related",
        reason: "The meeting discusses a hiring product and application workflows.",
        evidenceRefs: [`${recap.threadId}:body`],
        confidenceBand: "high",
        uncertaintyReasons: [],
        guarded: false,
      }],
      warnings: [],
      latencyMs: 100,
      calibratedConfidenceAvailable: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [recap] });

    expect(outcome.matches).toHaveLength(0);
    expect(outcome.notRelatedCount).toBe(0);
    expect(outcome.needsReview).toHaveLength(1);
    expect(outcome.needsReview[0]?.reason).toContain("does not establish");
  });

  it("preserves a model-confirmed interview recap with a personal candidacy anchor", async () => {
    const recap = message(
      20,
      "Recap of your meeting with example.com",
      "no-reply@fathom.video",
    );
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: recap.id,
        body: "This is a recap of your interview for the Senior Engineer role. The hiring team invited you to the next stage of your interview.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });
    mocks.classifyMailTopicsLocal.mockResolvedValue({
      schema: "seemless.mail_topic_relevance.v1",
      status: "used",
      provider: "ollama",
      model: "seemless-email-assessor:qwen3-4b-alignment-bf16",
      classifications: [{
        threadId: recap.threadId,
        relevance: "relevant",
        category: "interview_invite",
        reason: "The recap confirms the next interview stage for the recipient.",
        evidenceRefs: [`${recap.threadId}:body`],
        confidenceBand: "high",
        uncertaintyReasons: [],
        guarded: false,
      }],
      warnings: [],
      latencyMs: 100,
      calibratedConfidenceAvailable: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [recap] });

    expect(outcome.matches).toHaveLength(1);
    expect(outcome.matches[0]).toMatchObject({ category: "interview_invite", source: "model" });
    expect(outcome.notRelatedCount).toBe(0);
  });

  it("turns model unavailability into visible review work instead of a false zero", async () => {
    const candidate = message(3, "A quick note");
    mocks.fetchMailBodies.mockRejectedValue(new Error("body unavailable"));
    mocks.classifyMailTopicsLocal.mockResolvedValue({
      schema: "seemless.mail_topic_relevance.v1",
      status: "unavailable",
      provider: "ollama",
      model: "qwen3.5:27b",
      classifications: [],
      warnings: ["Ollama unavailable"],
      latencyMs: 20,
      calibratedConfidenceAvailable: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [candidate] });

    expect(outcome.matches).toHaveLength(0);
    expect(outcome.needsReview).toHaveLength(1);
    expect(outcome.modelStatus).toBe("unavailable");
    expect(outcome.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("bodies were unavailable"),
      "Ollama unavailable",
    ]));
  });

  it("stops after one unavailable model batch and preserves the remaining review work", async () => {
    const candidates = Array.from({ length: 5 }, (_, index) => message(
      30 + index,
      `Unclear update ${index + 1}`,
    ));
    mocks.fetchMailBodies.mockImplementation(async ({ messageIds }: { messageIds: string[] }) => ({
      schema: "seemless.mail_bodies.v1",
      items: messageIds.map((id) => ({
        id,
        body: "This message has unclear context.",
        bodyStatus: "available",
        bodyErrorCode: null,
      })),
      rawMailContentPersisted: false,
      writesToMailbox: false,
    }));
    mocks.classifyMailTopicsLocal.mockResolvedValue({
      schema: "seemless.mail_topic_relevance.v1",
      status: "unavailable",
      provider: "ollama",
      model: "seemless-email-assessor:qwen3-4b-alignment-bf16",
      classifications: [],
      warnings: ["Ollama did not return a Mail topic response."],
      latencyMs: 20_000,
      calibratedConfidenceAvailable: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: candidates });

    expect(mocks.classifyMailTopicsLocal).toHaveBeenCalledTimes(1);
    expect(outcome.matches).toHaveLength(0);
    expect(outcome.needsReview).toHaveLength(5);
    expect(outcome.modelStatus).toBe("unavailable");
    expect(outcome.warnings).toContain("Ollama did not return a Mail topic response.");
  });

  it("keeps classifier invocation failures as review work", async () => {
    const candidate = message(4, "A vague update");
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: candidate.id,
        body: "A short message with unclear context.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });
    mocks.classifyMailTopicsLocal.mockRejectedValue(new Error("native command unavailable"));

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [candidate] });

    expect(outcome.matches).toHaveLength(0);
    expect(outcome.needsReview).toHaveLength(1);
    expect(outcome.modelStatus).toBe("unavailable");
    expect(outcome.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("could not be reached"),
    ]));
  });

  it("keeps attachment-only application evidence in review without asking the model to guess", async () => {
    const candidate = message(5, "Regarding your application");
    mocks.fetchMailBodies.mockResolvedValue({
      schema: "seemless.mail_bodies.v1",
      items: [{
        id: candidate.id,
        body: "All details are in an attachment that was not supplied to this classifier.",
        bodyStatus: "available",
        bodyErrorCode: null,
      }],
      rawMailContentPersisted: false,
      writesToMailbox: false,
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: [candidate] });

    expect(mocks.classifyMailTopicsLocal).not.toHaveBeenCalled();
    expect(outcome.matches).toHaveLength(0);
    expect(outcome.needsReview).toHaveLength(1);
    expect(outcome.needsReview[0]?.reason).toContain("only in an attachment");
    expect(outcome.modelStatus).toBe("not_needed");
  });

  it("batches body reads while covering dozens of received messages", async () => {
    const candidates = Array.from({ length: 25 }, (_, index) => message(
      100 + index,
      `Ordinary update ${index + 1}`,
    ));
    mocks.fetchMailBodies.mockImplementation(async ({ messageIds }: { messageIds: string[] }) => ({
      schema: "seemless.mail_bodies.v1",
      items: messageIds.map((id) => ({
        id,
        body: "This is an unrelated account notification.",
        bodyStatus: "available",
        bodyErrorCode: null,
      })),
      rawMailContentPersisted: false,
      writesToMailbox: false,
    }));
    mocks.classifyMailTopicsLocal.mockImplementation(async (request: ClassifyMailTopicsRequestV1) => ({
      schema: "seemless.mail_topic_relevance.v1",
      status: "used",
      provider: "ollama",
      model: "qwen3.5:27b",
      classifications: request.items.map((item) => ({
        threadId: item.threadId,
        relevance: "not_relevant",
        category: "none",
        reason: "The message is an unrelated account notification.",
        evidenceRefs: [`${item.threadId}:body`],
        confidenceBand: "high",
        uncertaintyReasons: [],
        guarded: false,
      })),
      warnings: [],
      latencyMs: 10,
      calibratedConfidenceAvailable: false,
    }));

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: candidates });

    expect(mocks.fetchMailBodies).toHaveBeenCalledTimes(2);
    expect(mocks.fetchMailBodies.mock.calls[0]?.[0].messageIds).toHaveLength(24);
    expect(mocks.fetchMailBodies.mock.calls[1]?.[0].messageIds).toHaveLength(1);
    expect(outcome.bodiesRequestedCount).toBe(25);
    expect(outcome.bodiesAvailableCount).toBe(25);
    expect(outcome.notRelatedCount).toBe(25);
    expect(outcome.needsReview).toHaveLength(0);
    expect(outcome.modelStatus).toBe("used");
  });

  it("bounds semantic review time and keeps unfinished messages visible", async () => {
    const candidates = Array.from({ length: 5 }, (_, index) => message(
      200 + index,
      `Ordinary update ${index + 1}`,
    ));
    mocks.fetchMailBodies.mockImplementation(async ({ messageIds }: { messageIds: string[] }) => ({
      schema: "seemless.mail_bodies.v1",
      items: messageIds.map((id) => ({
        id,
        body: "This is an unrelated account notification.",
        bodyStatus: "available",
        bodyErrorCode: null,
      })),
      rawMailContentPersisted: false,
      writesToMailbox: false,
    }));
    let now = 1_000;
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
    mocks.classifyMailTopicsLocal.mockImplementation(async (request: ClassifyMailTopicsRequestV1) => {
      now += 25_001;
      return {
        schema: "seemless.mail_topic_relevance.v1",
        status: "used",
        provider: "ollama",
        model: "seemless-email-assessor:qwen3-4b-alignment-bf16",
        classifications: request.items.map((item) => ({
          threadId: item.threadId,
          relevance: "not_relevant",
          category: "none",
          reason: "The message is an unrelated account notification.",
          evidenceRefs: [`${item.threadId}:body`],
          confidenceBand: "high",
          uncertaintyReasons: [],
          guarded: false,
        })),
        warnings: [],
        latencyMs: 25_001,
        calibratedConfidenceAvailable: false,
      };
    });

    try {
      const outcome = await runMailTopicSearch({ topic: "job_search", messages: candidates });

      expect(mocks.classifyMailTopicsLocal).toHaveBeenCalledTimes(2);
      expect(mocks.classifyMailTopicsLocal.mock.calls[1]?.[0]).toMatchObject({
        model: "seemless-email-assessor:qwen3-4b-alignment-bf16",
        releaseAfter: false,
      });
      expect(outcome.notRelatedCount).toBe(4);
      expect(outcome.needsReview).toHaveLength(1);
      expect(outcome.needsReview[0]?.reason).toContain("did not return a valid verdict");
      expect(outcome.modelStatus).toBe("partial");
      expect(outcome.warnings).toContain(
        "The bounded local-model review time expired; unfinished messages remain visible for review.",
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("keeps the final multi-item batch warm until invalid-response retries finish", async () => {
    const candidates = [message(300, "Ordinary update A"), message(301, "Ordinary update B")];
    mocks.fetchMailBodies.mockImplementation(async ({ messageIds }: { messageIds: string[] }) => ({
      schema: "seemless.mail_bodies.v1",
      items: messageIds.map((id) => ({
        id,
        body: "This is an unrelated account notification.",
        bodyStatus: "available",
        bodyErrorCode: null,
      })),
      rawMailContentPersisted: false,
      writesToMailbox: false,
    }));
    mocks.classifyMailTopicsLocal.mockImplementation(async (request: ClassifyMailTopicsRequestV1) => {
      const base = {
        schema: "seemless.mail_topic_relevance.v1" as const,
        provider: "ollama" as const,
        model: "seemless-email-assessor:qwen3-4b-alignment-bf16",
        warnings: [],
        latencyMs: 10,
        calibratedConfidenceAvailable: false,
      };
      if (request.items.length > 1) {
        return { ...base, status: "invalid_response" as const, classifications: [] };
      }
      return {
        ...base,
        status: "used" as const,
        classifications: request.items.map((item) => ({
          threadId: item.threadId,
          relevance: "not_relevant" as const,
          category: "none" as const,
          reason: "The message is an unrelated account notification.",
          evidenceRefs: [`${item.threadId}:body`],
          confidenceBand: "high" as const,
          uncertaintyReasons: [],
          guarded: false,
        })),
      };
    });

    const outcome = await runMailTopicSearch({ topic: "job_search", messages: candidates });

    expect(mocks.classifyMailTopicsLocal).toHaveBeenCalledTimes(3);
    expect(mocks.classifyMailTopicsLocal.mock.calls.map(([request]) => request.releaseAfter)).toEqual([
      false,
      false,
      true,
    ]);
    expect(mocks.classifyMailTopicsLocal.mock.calls[1]?.[0].model).toBe(
      "seemless-email-assessor:qwen3-4b-alignment-bf16",
    );
    expect(outcome.notRelatedCount).toBe(2);
    expect(outcome.needsReview).toHaveLength(0);
    expect(outcome.retries).toBe(2);
    expect(outcome.modelStatus).toBe("used");
  });
});
