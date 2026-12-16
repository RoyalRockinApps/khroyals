/**
 * Daily verses from a file (Announcements → Daily verse → Load verses from a file; picked by
 * src/devotion/pickVerseFile.ts): a spreadsheet saved as CSV (or tab-separated), a row per day, with a header row naming
 * the columns:
 *
 *   Date, Reference, Verse, Thought
 *   1/5/2027, Psalm 118:24, "This is the day which the LORD hath made; we will rejoice and be glad in it.", A new start.
 *
 * Columns may be in any order and go by other names (Day for Date, Scripture or Passage for Reference, Text for Verse,
 * Devotion or Note for Thought); Thought may be left out. A file without a header is read as Date, Reference, Verse,
 * Thought when its first cell is a date. Dates read like "1/5/2027", "2027-01-05" or "Tue, Jan 5, 2027"; one without a
 * year ("Jan 5", "1/5") is the next such day from today. Each row keeps its row number in the spreadsheet (the header is
 * row 1), so problems point at it. The rules are daily_verse_save's (and daily_verse_import's). No app imports, so tests
 * run it.
 */
import type { VerseImportRow } from '../api/dailyVerse';
import { csvRows, extOf } from '../study/cardFile';

/** The most text read from a file: far more than a year of verses. */
export const VERSE_FILE_MAX_KB = 2048;
export const VERSE_FILE_EXTS = ['csv', 'tsv', 'txt'] as const;
/** The server's limits (daily_verse_save). */
export const VERSE_LIMITS = { reference: 80, verse: 800, thought: 1500, daysAhead: 366 } as const;

export type VerseFileRow = VerseImportRow & { problem: string | null };
export type VerseFile = {
  rows: VerseFileRow[];
  /** Columns the file needs but has no header for, in words ("Verse"); nothing is loaded while any are missing. */
  missing: string[];
};

type Col = 'day' | 'reference' | 'verse' | 'thought';
/** Header names for each column, squashed (lowercase letters only). */
const HEADS: Record<Col, string[]> = {
  day: ['date', 'day', 'schoolday', 'when'],
  reference: ['reference', 'ref', 'scripture', 'scripturereference', 'passage', 'citation', 'bibleref', 'biblereference', 'versereference'],
  verse: ['verse', 'text', 'versetext', 'scripturetext', 'words', 'bibleverse', 'kjv'],
  thought: ['thought', 'thoughts', 'thoughtfortheday', 'devotion', 'devotional', 'note', 'notes', 'reflection', 'message'],
};
const NEEDED: [Col, string][] = [['day', 'Date'], ['reference', 'Reference'], ['verse', 'Verse']];
const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const flat = (cell: string | undefined) => (cell ?? '').replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The separator in a spreadsheet file: a tab, or else whichever of comma and semicolon its first line has more of. */
function separatorOf(text: string, ext: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  if (ext === 'tsv' || first.includes('\t')) return '\t';
  const count = (ch: string) => first.split(ch).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (word: string) => {
  const w = word.toLowerCase().replace(/\.$/, '');
  const i = MONTHS.indexOf(w.slice(0, 3));
  return i >= 0 && (w.length === 3 || 'january february march april may june july august september sept october november december'.split(' ').includes(w)) ? i + 1 : 0;
};
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** Days after `day` (YYYY-MM-DD). */
export const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The day a date in a spreadsheet names (YYYY-MM-DD), or null; one without a year is the next from `today` on. */
export function parseDay(text: string, today: string): string | null {
  const t = flat(text).replace(/^(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)[a-z]*\.?,?\s+/i, '');
  let y = 0, m = 0, d = 0;
  let k: RegExpMatchArray | null;
  if ((k = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/))) [y, m, d] = [+k[1], +k[2], +k[3]];
  else if ((k = t.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?(?:\s+\d{1,2}:\d{2}.*)?$/))) [m, d, y] = [+k[1], +k[2], k[3] ? +k[3] : 0];
  else if ((k = t.match(/^([a-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i))) [m, d, y] = [monthOf(k[1]), +k[2], k[3] ? +k[3] : 0];
  else if ((k = t.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+\.?),?(?:\s+(\d{4}))?$/i))) [d, m, y] = [+k[1], monthOf(k[2]), k[3] ? +k[3] : 0];
  else return null;
  if (y > 0 && y < 100) y += 2000;
  const real = (yy: number) => {
    const at = new Date(Date.UTC(yy, m - 1, d));
    return m >= 1 && m <= 12 && at.getUTCFullYear() === yy && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? iso(yy, m, d) : null;
  };
  if (y) return real(y);
  const thisYear = +today.slice(0, 4);
  const now = real(thisYear);
  return now && now >= today ? now : real(thisYear + 1);
}

/** What's wrong with a row, in words, or null. */
function problemOf(r: VerseImportRow, raw: string, today: string): string | null {
  if (!r.day) return raw ? `Can't read the date “${raw}” (write it like 1/5/2027).` : 'No date.';
  if (r.day < today) return 'That day has passed.';
  if (r.day > plusDays(today, VERSE_LIMITS.daysAhead)) return 'More than a year ahead.';
  if (!r.reference) return 'No reference.';
  if (!r.verse) return 'No verse.';
  if (r.reference.length > VERSE_LIMITS.reference) return `The reference is over ${VERSE_LIMITS.reference} characters.`;
  if (r.verse.length > VERSE_LIMITS.verse) return `The verse is over ${VERSE_LIMITS.verse} characters.`;
  if (r.thought.length > VERSE_LIMITS.thought) return `The thought is over ${VERSE_LIMITS.thought.toLocaleString('en-US')} characters.`;
  return null;
}

/** A file's verses (by its name's extension), each row with its problem if it has one. */
export function readVerseFile(name: string, content: string, today: string): VerseFile {
  const text = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const all = csvRows(text, separatorOf(text, extOf(name)));
  const start = all.findIndex((r) => r.some((c) => flat(c)));
  if (start < 0) return { rows: [], missing: NEEDED.map(([, w]) => w) };
  const head = all[start].map((c) => squash(c));
  const at: Partial<Record<Col, number>> = {};
  for (const col of Object.keys(HEADS) as Col[]) {
    const i = head.findIndex((h) => HEADS[col].includes(h));
    if (i >= 0) at[col] = i;
  }
  // No header, but the first cell is a date: the columns are Date, Reference, Verse, Thought.
  const headerless = Object.keys(at).length === 0 && parseDay(all[start][0] ?? '', today) !== null;
  if (headerless) Object.assign(at, { day: 0, reference: 1, verse: 2, thought: 3 });
  const missing = NEEDED.filter(([col]) => at[col] === undefined).map(([, w]) => w);
  if (missing.length) return { rows: [], missing };

  const rows: VerseFileRow[] = [];
  const firstRow = new Map<string, number>();
  all.forEach((cells, i) => {
    if (i < start || (i === start && !headerless) || !cells.some((c) => flat(c))) return;
    const cell = (col: Col) => (at[col] === undefined ? '' : flat(cells[at[col]!]));
    const raw = cell('day');
    const row: VerseImportRow = { line: i + 1, day: parseDay(raw, today) ?? '', reference: cell('reference'), verse: cell('verse'), thought: cell('thought') };
    let problem = problemOf(row, raw, today);
    const before = firstRow.get(row.day);
    if (!problem && before) problem = `Same day as row ${before}.`;
    if (!problem) firstRow.set(row.day, row.line);
    rows.push({ ...row, problem });
  });
  return { rows, missing };
}

/** The rows to load: the ones without a problem. */
export const rowsToLoad = (file: VerseFile): VerseImportRow[] =>
  file.rows.filter((r) => !r.problem).map(({ problem: _, ...r }) => r);
