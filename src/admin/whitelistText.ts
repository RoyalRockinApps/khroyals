/**
 * Pasted whitelist rows (Admin portal → Who can sign up): one person a line, the email first, then first name, last
 * name and role, separated by commas or tabs. A header row is skipped. Being on the list is the person's approval, so
 * a line without a role takes `fallback`: the role picked for the paste, Parent unless the office picks another.
 * No app imports, so tests run it.
 */
const ROLES: Record<string, string> = {
  parent: 'parent', teacher: 'teacher', staff: 'staff', family: 'family', substitute: 'substitute', sub: 'substitute',
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type WhitelistRow = { email: string; firstName: string; lastName: string; role: string };

export function parseWhitelist(text: string, fallback = 'parent'): { rows: WhitelistRow[]; problems: string[] } {
  const rows: WhitelistRow[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((line, i) => {
    const cells = line.split(/\t|,/).map((c) => c.trim().replace(/^"|"$/g, '').trim());
    if (!cells.some(Boolean)) return;
    // The email can be in any cell; the others keep their order around it.
    const at = cells.findIndex((c) => EMAIL.test(c));
    if (at < 0) {
      if (i === 0 && /e-?mail/i.test(line)) return;   // a header
      problems.push(`Line ${i + 1}: no email address`);
      return;
    }
    const email = cells[at].toLowerCase();
    const rest = cells.filter((_, j) => j !== at);
    const roleCell = rest.find((c) => ROLES[c.toLowerCase()]);
    const names = rest.filter((c) => c && c !== roleCell);
    if (seen.has(email)) return;
    seen.add(email);
    const role = roleCell ? ROLES[roleCell.toLowerCase()] : fallback;
    rows.push({ email, firstName: names[0] ?? '', lastName: names.slice(1).join(' '), role });
  });
  return { rows, problems };
}
