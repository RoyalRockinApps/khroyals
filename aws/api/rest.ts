/**
 * /rest/v1/<table>: the part of PostgREST's table API the app uses (src/api/*: `sb().from(table)`), so those reads, and
 * the calendar's insert and delete, work unchanged against the AWS API. Everything runs as the caller, so RLS decides
 * what they see, as on Supabase.
 *
 *   select   *, columns, embedded tables through a foreign key: groups(name) (one row → an object),
 *            reactions(emoji, user_id) (many → an array), nested: poll_options(id, poll_votes(user_id))
 *   filters  col=eq|neq|gt|gte|lt|lte|like|ilike.value, col=in.(a,b), col=is.null|true|false, not.<op>, or=(a.eq.1,b.eq.2)
 *   order    order=a.desc.nullslast,b   limit / offset   Accept: application/vnd.pgrst.object+json (single())
 *   writes   POST (insert), PATCH (update), DELETE, with Prefer: return=representation|minimal
 *
 * Anything else is refused with 400 rather than guessed at. Names are checked against the catalog; values are parameters.
 */
import type { Tx } from './db';
import { apiError } from './errors';
import type { Answer } from './rpc';
import { ident, isName } from './sql';

export type SelectItem = { column: string } | { star: true } | { embed: string; items: SelectItem[] };
export type Condition = { column: string; op: string; value: string; not: boolean };
export type Order = { column: string; desc: boolean; nulls?: 'first' | 'last' };

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'columns', 'on_conflict']);
const OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'in', 'is']);
const COMPARE: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' };

const bad = (message: string) => apiError(400, 'PGRST100', message);

/** Splits on commas outside parentheses and double quotes. */
export function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, quoted = false, cur = '';
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '(') depth++;
    else if (!quoted && c === ')') depth--;
    if (c === ',' && depth === 0 && !quoted) { out.push(cur); cur = ''; } else cur += c;
  }
  if (depth !== 0 || quoted) throw bad(`Unbalanced parentheses or quotes in "${s}"`);
  out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x !== '');
}

export function parseSelect(s: string | null): SelectItem[] {
  if (!s || s === '*') return [{ star: true }];
  return splitTop(s).map((part): SelectItem => {
    if (part === '*') return { star: true };
    const embed = part.match(/^([a-z_][a-z0-9_]*)\((.*)\)$/s);
    if (embed) return { embed: embed[1], items: parseSelect(embed[2]) };
    if (!isName(part)) throw bad(`"${part}" isn't something the AWS API selects (plain columns and embedded tables only)`);
    return { column: part };
  });
}

/** One filter's text after the column, e.g. "eq.5", "not.is.null", "in.(a,b)". */
export function parseCondition(column: string, text: string): Condition {
  if (!isName(column)) throw bad(`"${column}" isn't a column name`);
  let not = false, rest = text;
  if (rest.startsWith('not.')) { not = true; rest = rest.slice(4); }
  const dot = rest.indexOf('.');
  const op = dot < 0 ? rest : rest.slice(0, dot);
  if (!OPS.has(op)) throw bad(`The filter "${op}" isn't supported by the AWS API`);
  return { column, op, value: dot < 0 ? '' : rest.slice(dot + 1), not };
}

/** or=(a.eq.1,b.is.null): flat conditions only. */
export function parseOr(text: string): Condition[] {
  if (!text.startsWith('(') || !text.endsWith(')')) throw bad('or= needs (…)');
  return splitTop(text.slice(1, -1)).map((c) => {
    const dot = c.indexOf('.');
    if (dot < 0) throw bad(`"${c}" isn't a condition`);
    return parseCondition(c.slice(0, dot), c.slice(dot + 1));
  });
}

export function parseOrder(text: string | null): Order[] {
  if (!text) return [];
  return splitTop(text).map((part) => {
    const [column, ...mods] = part.split('.');
    if (!isName(column)) throw bad(`Can't order by "${column}"`);
    const o: Order = { column, desc: false };
    for (const m of mods) {
      if (m === 'desc') o.desc = true;
      else if (m === 'asc') o.desc = false;
      else if (m === 'nullsfirst') o.nulls = 'first';
      else if (m === 'nullslast') o.nulls = 'last';
      else throw bad(`Unknown order "${m}"`);
    }
    return o;
  });
}

/** in.(a,"b,c") → ['a', 'b,c'] */
export function parseList(value: string): string[] {
  if (!value.startsWith('(') || !value.endsWith(')')) throw bad('in. needs (…)');
  return splitTop(value.slice(1, -1)).map((v) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v));
}

type Rel = { oid: number; name: string; columns: Map<string, string> };

class Catalog {
  private rels = new Map<string, Rel>();
  constructor(private tx: Tx) {}

  async rel(name: string): Promise<Rel> {
    if (!isName(name)) throw apiError(404, '42P01', `relation "public.${name}" does not exist`);
    const known = this.rels.get(name);
    if (known) return known;
    const cols = await this.tx.query<{ oid: number; column: string; type: string }>(
      `select c.oid::int as oid, a.attname::text as column, format_type(a.atttypid, a.atttypmod) as type
       from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
       where c.relnamespace = 'public'::regnamespace and c.relname = $1 and c.relkind in ('r', 'v', 'm', 'p', 'f')
       order by a.attnum`, [name]);
    if (!cols.length) throw apiError(404, '42P01', `relation "public.${name}" does not exist`);
    const rel = { oid: cols[0].oid, name, columns: new Map(cols.map((c) => [c.column, c.type])) };
    this.rels.set(name, rel);
    return rel;
  }

  /** The foreign key between two tables: `many` when the embedded table points at the parent (→ an array). */
  async link(parent: Rel, child: Rel): Promise<{ many: boolean; pairs: [string, string][] }> {
    const keys = await this.tx.query<{ from_oid: number; from_cols: string[]; to_cols: string[] }>(
      `select c.conrelid::int as from_oid,
              array(select a.attname::text from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i) as from_cols,
              array(select a.attname::text from unnest(c.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.i) as to_cols
       from pg_constraint c
       where c.contype = 'f' and ((c.conrelid = $1 and c.confrelid = $2) or (c.conrelid = $2 and c.confrelid = $1))`,
      [parent.oid, child.oid]);
    if (keys.length !== 1) {
      throw apiError(300, 'PGRST201', `Could not embed "${child.name}" in "${parent.name}": ${keys.length ? 'more than one relationship' : 'no relationship'} found`);
    }
    const k = keys[0];
    // Child → parent (reactions.post_id → posts.id): many children per parent row.
    if (k.from_oid === child.oid && parent.oid !== child.oid) return { many: true, pairs: k.from_cols.map((c, i) => [c, k.to_cols[i]]) };
    // Parent → child (posts.group_id → groups.id): one row. Pairs are [child column, parent column].
    return { many: false, pairs: k.to_cols.map((c, i) => [c, k.from_cols[i]]) };
  }
}

/** The select list for `rel` read as `alias` (embeds become correlated subqueries). */
async function selectList(cat: Catalog, rel: Rel, alias: string, items: SelectItem[], depth: number): Promise<string> {
  if (depth > 4) throw bad('Embedded too deep');
  const parts: string[] = [];
  for (const item of items) {
    if ('star' in item) parts.push(`${alias}.*`);
    else if ('column' in item) {
      if (!rel.columns.has(item.column)) throw apiError(400, '42703', `column ${rel.name}.${item.column} does not exist`);
      parts.push(`${alias}.${ident(item.column)}`);
    } else {
      const child = await cat.rel(item.embed);
      const { many, pairs } = await cat.link(rel, child);
      const inner = `_e${depth + 1}`;
      const list = await selectList(cat, child, inner, item.items, depth + 1);
      const join = pairs.map(([c, p]) => `${inner}.${ident(c)} = ${alias}.${ident(p)}`).join(' and ');
      const rows = `select ${list} from public.${ident(child.name)} ${inner} where ${join}`;
      parts.push(many
        ? `(select coalesce(json_agg(_x), '[]'::json) from (${rows}) _x) as ${ident(item.embed)}`
        : `(select to_json(_x) from (${rows} limit 1) _x) as ${ident(item.embed)}`);
    }
  }
  return parts.join(', ');
}

type Query = { conditions: Condition[]; ors: Condition[][]; order: Order[]; limit?: number; offset?: number; select: SelectItem[] };

export function parseQuery(params: URLSearchParams): Query {
  const q: Query = { conditions: [], ors: [], order: parseOrder(params.get('order')), select: parseSelect(params.get('select')) };
  for (const [k, v] of params) {
    if (k === 'or') q.ors.push(parseOr(v));
    else if (!RESERVED.has(k)) q.conditions.push(parseCondition(k, v));
  }
  for (const [k, field] of [['limit', 'limit'], ['offset', 'offset']] as const) {
    const v = params.get(k);
    if (v !== null) {
      if (!/^\d+$/.test(v)) throw bad(`${k} must be a whole number`);
      q[field] = Number(v);
    }
  }
  return q;
}

/** WHERE for the conditions, adding their values to `params`. */
function where(rel: Rel, alias: string, q: Query, params: unknown[]): string {
  const one = (c: Condition): string => {
    const type = rel.columns.get(c.column);
    if (!type) throw apiError(400, '42703', `column ${rel.name}.${c.column} does not exist`);
    const col = `${alias}.${ident(c.column)}`;
    let sql: string;
    if (c.op === 'is') {
      const v = c.value.toLowerCase();
      if (!['null', 'true', 'false', 'unknown', 'not_null'].includes(v)) throw bad(`is.${c.value} isn't supported`);
      sql = v === 'not_null' ? `${col} is not null` : `${col} is ${v}`;
    } else if (c.op === 'in') {
      params.push(JSON.stringify(parseList(c.value)));
      sql = `${col} = any(array(select _v::${type} from json_array_elements_text($${params.length}::json) _v))`;
    } else if (c.op === 'like' || c.op === 'ilike') {
      params.push(c.value.replace(/\*/g, '%'));
      sql = `${col}::text ${COMPARE[c.op]} $${params.length}`;
    } else {
      params.push(c.value);
      sql = `${col} ${COMPARE[c.op]} $${params.length}::${type}`;
    }
    return c.not ? `not (${sql})` : sql;
  };
  const all = [...q.conditions.map(one), ...q.ors.map((group) => `(${group.map(one).join(' or ')})`)];
  return all.length ? ` where ${all.join(' and ')}` : '';
}

function orderBy(rel: Rel, alias: string, order: Order[]): string {
  if (!order.length) return '';
  return ` order by ${order.map((o) => {
    if (!rel.columns.has(o.column)) throw apiError(400, '42703', `column ${rel.name}.${o.column} does not exist`);
    return `${alias}.${ident(o.column)} ${o.desc ? 'desc' : 'asc'}${o.nulls ? ` nulls ${o.nulls}` : ''}`;
  }).join(', ')}`;
}

export type RestRequest = { method: string; table: string; params: URLSearchParams; headers: Record<string, string | undefined>; body?: unknown };

const header = (h: Record<string, string | undefined>, name: string) =>
  Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1] ?? '';

/** Answers one /rest/v1/<table> request inside the caller's transaction. */
export async function tableRequest(tx: Tx, req: RestRequest): Promise<Answer> {
  const cat = new Catalog(tx);
  const rel = await cat.rel(req.table);
  const q = parseQuery(req.params);
  const single = header(req.headers, 'accept').includes('application/vnd.pgrst.object+json');
  const representation = header(req.headers, 'prefer').includes('return=representation');
  const params: unknown[] = [];
  const method = req.method.toUpperCase();

  const shape = async (source: string, tail = '') => {
    const list = await selectList(cat, rel, '_t0', q.select, 0);
    const [row] = await tx.query<{ v: unknown[] }>(`select coalesce(json_agg(_x), '[]'::json) as v from (select ${list} from ${source} _t0${tail}) _x`, params);
    return row.v;
  };
  const answer = (rows: unknown[], status: number): Answer => {
    if (!single) return { status, body: rows };
    if (rows.length !== 1) {
      throw apiError(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned', `The result contains ${rows.length} rows`);
    }
    return { status, body: rows[0] };
  };

  if (method === 'GET' || method === 'HEAD') {
    const tail = `${where(rel, '_t0', q, params)}${orderBy(rel, '_t0', q.order)}${q.limit !== undefined ? ` limit ${q.limit}` : ''}${q.offset !== undefined ? ` offset ${q.offset}` : ''}`;
    return answer(await shape(`public.${ident(rel.name)}`, tail), 200);
  }

  if (method === 'POST' || method === 'PATCH') {
    const rows = Array.isArray(req.body) ? req.body : [req.body];
    if (!rows.length || rows.some((r) => r === null || typeof r !== 'object' || Array.isArray(r))) throw apiError(400, 'PGRST102', 'Send a JSON object or an array of them');
    if (method === 'PATCH' && rows.length !== 1) throw apiError(400, 'PGRST102', 'An update takes one JSON object');
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r as object)))].sort();
    for (const k of keys) if (!rel.columns.has(k)) throw apiError(400, 'PGRST204', `Could not find the '${k}' column of '${rel.name}' in the schema cache`);
    if (!keys.length) throw apiError(400, 'PGRST102', 'Nothing to write');
    const columns = keys.map((k) => `${ident(k)} ${rel.columns.get(k)}`).join(', ');
    params.push(JSON.stringify(method === 'POST' ? rows : rows[0]));
    let write: string;
    if (method === 'POST') {
      write = `insert into public.${ident(rel.name)} (${keys.map(ident).join(', ')}) select ${keys.map((k) => `_r.${ident(k)}`).join(', ')}
               from json_to_recordset($1::json) as _r(${columns}) returning *`;
    } else {
      const filter = where(rel, '_t0', q, params);
      if (!filter) throw apiError(400, 'PGRST106', 'An update needs a filter');
      write = `update public.${ident(rel.name)} _t0 set ${keys.map((k) => `${ident(k)} = _r.${ident(k)}`).join(', ')}
               from json_to_record($1::json) as _r(${columns})${filter} returning _t0.*`;
    }
    if (!representation) {
      await tx.query(write, params);
      return { status: method === 'POST' ? 201 : 204 };
    }
    return answer(await shapeWritten(tx, cat, rel, q, write, params), method === 'POST' ? 201 : 200);
  }

  if (method === 'DELETE') {
    const filter = where(rel, '_t0', q, params);
    if (!filter) throw apiError(400, 'PGRST106', 'A delete needs a filter');
    const write = `delete from public.${ident(rel.name)} _t0${filter} returning _t0.*`;
    if (!representation) {
      await tx.query(write, params);
      return { status: 204 };
    }
    return answer(await shapeWritten(tx, cat, rel, q, write, params), 200);
  }

  throw apiError(405, 'PGRST117', `${req.method} isn't supported`);
}

/** The written rows, shaped by ?select= like a read (RLS still has to let the caller see them, as on Supabase). */
async function shapeWritten(tx: Tx, cat: Catalog, rel: Rel, q: Query, write: string, params: unknown[]): Promise<unknown[]> {
  const list = await selectList(cat, rel, '_t0', q.select, 0);
  const [row] = await tx.query<{ v: unknown[] }>(
    `with _w as (${write}) select coalesce(json_agg(_x), '[]'::json) as v from (select ${list} from _w _t0) _x`, params);
  return row.v;
}
