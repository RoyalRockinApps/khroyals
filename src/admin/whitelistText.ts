/**
 * Pasted whitelist rows (Admin portal → Who can sign up): one person a line, separated by commas or tabs. Being on the
 * list is the person's approval and says what they may see, so nothing here is guessed: a line that could be read two
 * ways is a problem, and nothing is added while there's one.
 *
 * With a header row (Email, First name, Last name, Role; any order, Name for a full name) each column is what its header
 * says. Without one, the email may be in any cell and the others go in order: first name, last name, role. Only an empty
 * role takes `fallback`: the role picked for the paste, Parent unless the office picks another. No app imports, so tests
 * run it.
 */
import { csvRows } from '../study/cardFile';

const ROLES: Record<string, string> = {
  parent: 'parent', parents: 'parent', teacher: 'teacher', teachers: 'teacher', staff: 'staff', family: 'family',
  substitute: 'substitute', substitutes: 'substitute', sub: 'substitute', subs: 'substitute',
};
const ROLE_LIST = 'Parent, Teacher, Staff, Family or Substitute';
const EMAIL = /^[^@\s<>()[\]",;:\\]+@[^@\s<>()[\]",;:\\]+\.[^@\s<>()[\]",;:\\]+$/;
const HEADS = {
  email: ['email', 'emails', 'emailaddress', 'mail'],
  first: ['first', 'firstname', 'givenname'],
  last: ['last', 'lastname', 'surname', 'familyname'],
  name: ['name', 'fullname'],
  role: ['role', 'roles', 'type', 'kind', 'accounttype', 'usertype', 'position'],
} as const;
type Column = keyof typeof HEADS;

export type WhitelistRow = { email: string; firstName: string; lastName: string; role: string };
export type WhitelistPaste = {
  rows: WhitelistRow[];
  problems: string[];
  /** Emails whose line had no role, so they took the one picked for the paste. */
  defaulted: string[];
  /** Header names of columns that aren't used ("Phone"). */
  unused: string[];
};

const word = (cell: string) => cell.toLowerCase().trim();
const say = (role: string) => role.charAt(0).toUpperCase() + role.slice(1);

/** Which column is which, when this is a header row (it names an email column), or null. */
function readHeader(cells: string[]): { at: Partial<Record<Column, number>>; unused: string[]; twice: string[] } | null {
  const heads = cells.map((c) => c.toLowerCase().replace(/[^a-z]/g, ''));
  const at: Partial<Record<Column, number>> = {};
  const twice: string[] = [];
  for (const [column, names] of Object.entries(HEADS) as [Column, readonly string[]][]) {
    const found = heads.flatMap((h, i) => (names.includes(h) ? [i] : []));
    if (found.length) at[column] = found[0];
    if (found.length > 1) twice.push(cells[found[0]]);
  }
  // "Parent email", "School e-mail": the one column that says email.
  if (at.email === undefined) {
    const found = heads.flatMap((h, i) => (h.includes('email') ? [i] : []));
    if (!found.length) return null;
    at.email = found[0];
    if (found.length > 1) twice.push('Email');
  }
  if (at.first !== undefined || at.last !== undefined) delete at.name;
  const used = new Set(Object.values(at));
  return { at, twice, unused: cells.filter((c, i) => c && !used.has(i)) };
}

/** "Jane Marie Doe" or "Doe, Jane Marie" → first and last name. */
function splitName(name: string): [string, string] {
  const comma = name.indexOf(',');
  if (comma >= 0) return [name.slice(comma + 1).trim(), name.slice(0, comma).trim()];
  const space = name.lastIndexOf(' ');
  return space < 0 ? [name, ''] : [name.slice(0, space).trim(), name.slice(space + 1)];
}

export function parseWhitelist(text: string, fallback = 'parent'): WhitelistPaste {
  const problems: string[] = [];
  const found = new Map<string, WhitelistRow & { line: number; given: boolean }>();
  let head: ReturnType<typeof readHeader> = null;
  let width = 0;
  let started = false;
  text.split(/\r\n?|\n/).forEach((line, i) => {
    const cells = (csvRows(line, line.includes('\t') ? '\t' : ',')[0] ?? []).map((c) => c.trim());
    if (!cells.some(Boolean)) return;
    const problem = (what: string) => { problems.push(`Line ${i + 1}: ${what}`); };
    const emails = cells.flatMap((c, j) => (EMAIL.test(c) ? [j] : []));
    if (!started) {
      started = true;
      head = emails.length ? null : readHeader(cells);
      if (head) {
        width = cells.length;
        head.twice.forEach((h) => problem(`there's more than one ${h} column`));
        return;
      }
    }

    let email = '', first = '', last = '', role = '';
    if (head) {
      const at = head.at;
      const cell = (c: Column) => (at[c] === undefined ? '' : cells[at[c]!] ?? '');
      email = cell('email');
      if (!EMAIL.test(email)) return problem(email ? `“${email}” isn't an email address` : 'no email address');
      if (cells.slice(width).some(Boolean)) return problem('it has more columns than the header row');
      [first, last] = at.name === undefined ? [cell('first'), cell('last')] : splitName(cell('name'));
      role = cell('role');
    } else {
      if (emails.length !== 1) return problem(emails.length ? 'two email addresses' : 'no email address');
      email = cells[emails[0]];
      const rest = cells.filter((_, j) => j !== emails[0]);
      if (rest.slice(3).some(Boolean)) return problem('more than an email, first name, last name and role');
      [first = '', last = '', role = ''] = rest;
      // "jane@example.com, Jane Doe, Teacher": a name or a role? Only a line with all its cells says.
      const end = rest.filter(Boolean).at(-1) ?? '';
      if (rest.length < 3 && ROLES[word(end)]) {
        return problem(`can't tell whether “${end}” is a name or the role. Write email, first name, last name, role (with nothing between the commas for a missing one)`);
      }
    }
    if (role && !ROLES[word(role)]) return problem(`“${role}” isn't a role (${ROLE_LIST})`);

    const row = { email: email.toLowerCase(), firstName: first, lastName: last, role: role ? ROLES[word(role)] : fallback, line: i + 1, given: !!role };
    const before = found.get(row.email);
    if (!before) { found.set(row.email, row); return; }
    // The same person twice is fine when both lines say the same.
    const both = `Lines ${before.line} and ${row.line}: ${row.email}`;
    const name = (r: WhitelistRow) => `${r.firstName} ${r.lastName}`.trim();
    if (before.role !== row.role) problems.push(`${both} is both ${say(before.role)} and ${say(row.role)}`);
    else if (name(before) && name(row) && word(name(before)) !== word(name(row))) problems.push(`${both} has two names (${name(before)}, ${name(row)})`);
    else if (!name(before)) found.set(row.email, { ...before, firstName: row.firstName, lastName: row.lastName });
  });
  const people = [...found.values()];
  return {
    rows: people.map(({ line: _, given: __, ...row }) => row), problems,
    defaulted: people.filter((p) => !p.given).map((p) => p.email),
    unused: (head as ReturnType<typeof readHeader>)?.unused ?? [],
  };
}

/** Someone already on the list. */
type Listed = { email: string; firstName: string; lastName: string; role: string | null; tier: string | null; usedAt?: string | null };
export type ReviewedRow = WhitelistRow & {
  /** The line had no role. */
  defaulted: boolean;
  /** Added, changed (from `was`), or on the list like this already (left alone). */
  state: 'new' | 'change' | 'same'; was: string | null; signedUp: boolean;
};

/**
 * What adding the paste would do, next to who's on the list now. A line without a role keeps the role someone already
 * has there, and one without a name keeps the name. An entry with an admin role is never changed by a paste.
 */
export function reviewWhitelist(paste: WhitelistPaste, entries: Listed[]): { rows: ReviewedRow[]; problems: string[] } {
  const listed = new Map(entries.map((e) => [e.email.toLowerCase(), e]));
  const problems = [...paste.problems];
  const rows = paste.rows.map((r): ReviewedRow => {
    const defaulted = paste.defaulted.includes(r.email);
    const now = listed.get(r.email);
    if (!now) return { ...r, defaulted, state: 'new', was: null, signedUp: false };
    const was = now.role ?? 'parent';
    const next = { ...r, role: defaulted ? was : r.role, ...(r.firstName || r.lastName ? null : { firstName: now.firstName, lastName: now.lastName }) };
    if (now.tier && next.role !== was) problems.push(`${r.email} has an admin role on the list, so change that entry by itself`);
    const same = next.role === was && (!!now.tier || (next.firstName === now.firstName && next.lastName === now.lastName));
    return { ...next, defaulted, state: same ? 'same' : 'change', was, signedUp: !!now.usedAt };
  });
  return { rows, problems };
}

/** The rows to send: the ones that change something. */
export const rowsToSave = (rows: ReviewedRow[]): WhitelistRow[] =>
  rows.filter((r) => r.state !== 'same').map(({ email, firstName, lastName, role }) => ({ email, firstName, lastName, role }));
