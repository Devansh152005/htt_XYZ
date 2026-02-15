import { describe, expect, it } from "vitest";
import {
  normalizeEmail,
  normalizePhone,
  scoreLeadQuality,
  validateFollowUpTaskInput,
  validateLeadInput,
  validateLeadPatch,
  validateTextNote,
} from "../src/utils";

describe("normalize helpers", () => {
  it("normalizes email", () => {
    expect(normalizeEmail("  Test@Email.COM ")).toBe("test@email.com");
  });

  it("normalizes phone and last10", () => {
    const result = normalizePhone("+91 98765-43210");
    expect(result.normalizedPhone).toBe("919876543210");
    expect(result.phoneLast10).toBe("9876543210");
  });
});

describe("quality scoring", () => {
  it("scores high for rich profile", () => {
    expect(
      scoreLeadQuality({
        role: "CFO",
        email: "a@b.com",
        phone: "9999999999",
        company: "Acme",
        tags: ["retirement"],
      }),
    ).toBe("high");
  });
});

describe("validation helpers", () => {
  it("accepts valid lead input", () => {
    const input = validateLeadInput({
      name: "Riya Sharma",
      company: "Apex Metals",
      role: "CFO",
      phone: "+91 9876543210",
      email: "riya@apexmetals.com",
      city: "Mumbai",
      tags: ["Tax", "Retirement"],
      source: "stall",
      eventName: "Finideas Expo",
      capturedBy: "operator",
    });
    expect(input.tags).toEqual(["tax", "retirement"]);
  });

  it("rejects invalid email", () => {
    expect(() =>
      validateLeadInput({
        name: "Riya Sharma",
        company: "",
        role: "",
        phone: "",
        email: "not-an-email",
        city: "",
        tags: [],
        source: "stall",
        eventName: "Expo",
        capturedBy: "op",
      }),
    ).toThrow("email format is invalid");
  });

  it("rejects immutable lead patch fields", () => {
    expect(() => validateLeadPatch({ updatedBy: "someone" })).toThrow("cannot be updated");
  });

  it("rejects invalid task meeting link", () => {
    expect(() => validateFollowUpTaskInput({ meetingLink: "ftp://example.com/room" })).toThrow(
      "meetingLink must be a valid URL",
    );
  });

  it("rejects empty note text", () => {
    expect(() => validateTextNote("   ")).toThrow("text is required");
  });
});
