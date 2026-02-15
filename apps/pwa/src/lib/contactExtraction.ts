import type { LeadInput } from "@finideas/core";

export function extractLeadFromText(text: string): Partial<LeadInput> {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const joined = lines.join(" \n ");
  const email = joined.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.trim();
  const phone = joined.match(/(\+?\d[\d\s().-]{7,}\d)/)?.[1]?.trim();

  const extracted: Partial<LeadInput> = {};
  if (lines[0]) extracted.name = lines[0];
  if (lines[1]) extracted.company = lines[1];
  if (email) extracted.email = email;
  if (phone) extracted.phone = phone;

  return extracted;
}
