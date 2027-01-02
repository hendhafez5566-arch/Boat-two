export const LOCAL_TEMPLATE_STATUSES = ['DRAFT', 'SUBMITTING', 'SUBMISSION_UNKNOWN', 'ARCHIVED'] as const;

export const PROVIDER_TEMPLATE_STATUS = {
  pending: 'PENDING',
  approved: 'APPROVED',
  rejected: 'REJECTED',
  paused: 'PAUSED',
  disabled: 'DISABLED',
  in_appeal: 'IN_APPEAL',
  limit_exceeded: 'LIMIT_EXCEEDED',
  unknown: 'UNKNOWN',
} as const;

export const TEMPLATE_STATUSES = [
  ...LOCAL_TEMPLATE_STATUSES,
  ...Object.values(PROVIDER_TEMPLATE_STATUS),
] as const;

export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export function toTemplateStatus(raw: string): { status: TemplateStatus; known: boolean } {
  const status = TEMPLATE_STATUSES.find((value) => value === raw.toUpperCase());
  return status ? { status, known: true } : { status: 'UNKNOWN', known: false };
}
