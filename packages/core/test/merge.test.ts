import { describe, expect, it } from "vitest";
import type { LeadDoc } from "@finideas/shared";
import { mergeLeadPair } from "../src/merge";

function createLead(overrides: Partial<LeadDoc>): LeadDoc {
  return {
    _id: "lead:1",
    type: "lead",
    name: "John",
    company: "ABC",
    role: "Manager",
    phone: "9999999999",
    email: "john@abc.com",
    city: "Mumbai",
    tags: ["tax"],
    source: "stall",
    eventName: "FinExpo",
    capturedAt: "2026-01-01T10:00:00.000Z",
    capturedBy: "A",
    stage: "captured",
    qualityScore: "medium",
    needsReview: false,
    duplicateCandidateIds: [],
    createdAt: "2026-01-01T10:00:00.000Z",
    updatedAt: "2026-01-01T10:00:00.000Z",
    updatedBy: "A",
    deviceId: "dev-1",
    normalizedEmail: "john@abc.com",
    normalizedPhone: "9999999999",
    phoneLast10: "9999999999",
    fieldUpdatedAt: {
      name: "2026-01-01T10:00:00.000Z",
      company: "2026-01-01T10:00:00.000Z",
      role: "2026-01-01T10:00:00.000Z",
      phone: "2026-01-01T10:00:00.000Z",
      email: "2026-01-01T10:00:00.000Z",
      city: "2026-01-01T10:00:00.000Z",
    },
    ...overrides,
  };
}

describe("mergeLeadPair", () => {
  it("keeps latest non-empty fields and unions tags", () => {
    const base = createLead({
      company: "ABC",
      tags: ["tax"],
      fieldUpdatedAt: { company: "2026-01-01T10:00:00.000Z" },
    });
    const incoming = createLead({
      _id: "lead:2",
      company: "ABC Capital",
      tags: ["retirement"],
      updatedAt: "2026-01-01T11:00:00.000Z",
      fieldUpdatedAt: { company: "2026-01-01T11:00:00.000Z" },
    });

    const merged = mergeLeadPair(base, incoming);
    expect(merged.company).toBe("ABC Capital");
    expect(merged.tags.sort()).toEqual(["retirement", "tax"]);
  });
});
