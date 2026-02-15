import type { FieldUpdatedAt, LeadDoc } from "@finideas/shared";

function chooseField(
  aValue: string,
  bValue: string,
  aUpdatedAt: string,
  bUpdatedAt: string,
): string {
  if (!aValue && bValue) return bValue;
  if (!bValue && aValue) return aValue;
  if (!aValue && !bValue) return "";
  return new Date(aUpdatedAt).getTime() >= new Date(bUpdatedAt).getTime() ? aValue : bValue;
}

export function mergeLeadPair(base: LeadDoc, incoming: LeadDoc): LeadDoc {
  const fieldUpdatedAt: FieldUpdatedAt = {
    ...base.fieldUpdatedAt,
    ...incoming.fieldUpdatedAt,
  };

  const merged: LeadDoc = {
    ...base,
    name: chooseField(
      base.name,
      incoming.name,
      base.fieldUpdatedAt.name ?? base.updatedAt,
      incoming.fieldUpdatedAt.name ?? incoming.updatedAt,
    ),
    company: chooseField(
      base.company,
      incoming.company,
      base.fieldUpdatedAt.company ?? base.updatedAt,
      incoming.fieldUpdatedAt.company ?? incoming.updatedAt,
    ),
    role: chooseField(
      base.role,
      incoming.role,
      base.fieldUpdatedAt.role ?? base.updatedAt,
      incoming.fieldUpdatedAt.role ?? incoming.updatedAt,
    ),
    phone: chooseField(
      base.phone,
      incoming.phone,
      base.fieldUpdatedAt.phone ?? base.updatedAt,
      incoming.fieldUpdatedAt.phone ?? incoming.updatedAt,
    ),
    email: chooseField(
      base.email,
      incoming.email,
      base.fieldUpdatedAt.email ?? base.updatedAt,
      incoming.fieldUpdatedAt.email ?? incoming.updatedAt,
    ),
    city: chooseField(
      base.city,
      incoming.city,
      base.fieldUpdatedAt.city ?? base.updatedAt,
      incoming.fieldUpdatedAt.city ?? incoming.updatedAt,
    ),
    tags: [...new Set([...base.tags, ...incoming.tags])],
    qualityScore:
      new Date(base.updatedAt).getTime() >= new Date(incoming.updatedAt).getTime()
        ? base.qualityScore
        : incoming.qualityScore,
    updatedAt:
      new Date(base.updatedAt).getTime() >= new Date(incoming.updatedAt).getTime()
        ? base.updatedAt
        : incoming.updatedAt,
    updatedBy:
      new Date(base.updatedAt).getTime() >= new Date(incoming.updatedAt).getTime()
        ? base.updatedBy
        : incoming.updatedBy,
    needsReview: false,
    duplicateCandidateIds: [],
    fieldUpdatedAt,
  };

  return merged;
}
