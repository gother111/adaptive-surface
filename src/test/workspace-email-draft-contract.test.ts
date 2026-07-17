import { describe, expect, it } from "vitest";
import {
  WORKSPACE_EMAIL_DRAFT_PRODUCER,
  WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
  createWorkspaceEmailDraftSurfacePropsV1,
  readWorkspaceEmailDraftSurfacePropsV1,
} from "@/workspace/email-draft-contract";

function validProps() {
  return createWorkspaceEmailDraftSurfacePropsV1({
    to: "Lina <lina@example.test>",
    subject: "Launch review",
    body: "Hi Lina,\n\nHere is the draft.\n\nBest,",
    tone: "warm",
    statusLabel: "Draft only",
    statusDetail: "Nothing has been sent.",
    safetyChecklist: ["Review recipient and body."],
  }, {
    contentRevision: 3,
    editedFields: ["subject"],
  });
}

describe("workspace email-draft V1 contract", () => {
  it("round-trips the closed producer contract without inventing values", () => {
    const props = validProps();

    expect(props).toMatchObject({
      schemaVersion: WORKSPACE_EMAIL_DRAFT_SCHEMA_VERSION,
      producer: WORKSPACE_EMAIL_DRAFT_PRODUCER,
      contentRevision: 3,
      editedFields: ["subject"],
      to: "Lina <lina@example.test>",
      subject: "Launch review",
    });
    expect(readWorkspaceEmailDraftSurfacePropsV1(props)).toEqual(props);
  });

  it.each([
    ["unversioned legacy props", { to: "Lina", subject: "Hello", body: "Hi", tone: "warm" }],
    ["wrong version", { ...validProps(), schemaVersion: 2 }],
    ["wrong producer", { ...validProps(), producer: "model" }],
    ["extra root field", { ...validProps(), executeNow: true }],
    ["fractional revision", { ...validProps(), contentRevision: 1.5 }],
    ["duplicate edited field", { ...validProps(), editedFields: ["body", "body"] }],
    ["unknown edited field", { ...validProps(), editedFields: ["attachments"] }],
    ["invalid tone", { ...validProps(), tone: "urgent" }],
    ["subject line break", { ...validProps(), subject: "Hello\nBcc: everyone" }],
    ["body control character", { ...validProps(), body: "Hello\u0000world" }],
    ["oversized recipient", { ...validProps(), to: "x".repeat(2_049) }],
    ["unversioned provenance labels", { ...validProps(), sourceChips: ["Calendar"] }],
    ["unknown approval key", {
      ...validProps(),
      approval: {
        actionId: "open_mail_compose",
        previewRevision: "preview:1",
        execute: true,
      },
    }],
  ] as const)("fails closed for %s", (_label, value) => {
    expect(readWorkspaceEmailDraftSurfacePropsV1(value)).toBeNull();
  });

  it("accepts only the exact non-executing approval reference shape", () => {
    const props = {
      ...validProps(),
      approval: {
        actionId: "open_mail_compose",
        previewRevision: "approval-preview:open_mail_compose:1",
      },
    };

    expect(readWorkspaceEmailDraftSurfacePropsV1(props)?.approval).toEqual(props.approval);
    expect(readWorkspaceEmailDraftSurfacePropsV1({
      ...props,
      approval: { ...props.approval, actionId: "mail.send" },
    })).toBeNull();
  });

  it("rejects objects with non-plain prototypes", () => {
    const prototyped = Object.assign(Object.create({ inheritedAuthority: true }), validProps());
    expect(readWorkspaceEmailDraftSurfacePropsV1(prototyped)).toBeNull();
  });
});
