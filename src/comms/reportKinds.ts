/** Report and block's lists (src/api/moderation.ts). No app imports, so tests compare them with the database. */
/** Where a message lives; the database's `content_reports.kind` check lists the same. */
export const REPORT_KINDS = ['post', 'comment', 'board', 'team', 'volunteer', 'teacher', 'family', 'question'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** Why; the database's `content_reports.reason` check lists the same keys. */
export const REPORT_REASONS = [
  { key: 'bullying', label: 'Bullying or harassment' },
  { key: 'inappropriate', label: 'Inappropriate or offensive' },
  { key: 'spam', label: 'Spam' },
  { key: 'unsafe', label: 'Someone may be unsafe' },
  { key: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['key'];
export const reasonLabel = (r: string) => REPORT_REASONS.find((x) => x.key === r)?.label ?? r;

