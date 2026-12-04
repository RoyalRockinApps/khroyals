/**
 * POST /rest/v1/rpc/<function>: calls a public function with named arguments and answers like PostgREST, so
 * supabase-js's `rpc()` (src/api/client.ts) works unchanged against the AWS API.
 *
 *   returns void          → 204, no body
 *   returns setof / table → a JSON array (of objects, or of values for setof a plain type)
 *   anything else         → that value as JSON (an object for a row type)
 *
 * The function is chosen like PostgREST chooses it: the one whose parameter names cover the arguments sent and whose
 * parameters without a default were all sent; an exact match wins over one that fills the rest with defaults.
 * Arguments are read with json_to_record, so JSON arrays become Postgres arrays and nulls stay null.
 */
import type { Tx } from './db';
import { apiError } from './errors';
import { ident, isName } from './sql';

export type Answer = { status: number; body?: unknown; headers?: Record<string, string> };

type Fn = { oid: number; set: boolean; nargs: number; ndefaults: number; names: string[]; modes: string[]; types: string[]; ret: string };

const LOOKUP = `
  select p.oid::int as oid, p.proretset as set, p.pronargs::int as nargs, p.pronargdefaults::int as ndefaults,
         coalesce(p.proargnames, array[]::text[]) as names, coalesce(p.proargmodes::text[], array[]::text[]) as modes,
         array(select format_type(a.t, null) from unnest(p.proargtypes::oid[]) with ordinality as a(t, i) order by a.i) as types,
         t.typname::text as ret
  from pg_proc p join pg_type t on t.oid = p.prorettype
  where p.pronamespace = 'public'::regnamespace and p.proname = $1 and p.prokind = 'f'`;

/** The names of a function's input parameters, in order ('' for an unnamed one). */
export function inputNames(f: Pick<Fn, 'names' | 'modes' | 'nargs'>): string[] {
  if (!f.modes.length) return Array.from({ length: f.nargs }, (_, i) => f.names[i] ?? '');
  return f.names.filter((_, i) => ['i', 'b', 'v'].includes(f.modes[i]));
}

/** PostgREST's overload choice for these argument names (exported for tests). */
export function choose<F extends Pick<Fn, 'names' | 'modes' | 'nargs' | 'ndefaults'>>(fns: F[], keys: string[]): F | undefined {
  const fits = fns.filter((f) => {
    const names = inputNames(f);
    if (names.some((n) => n === '')) return keys.length === 0 && f.nargs === f.ndefaults;
    const required = names.slice(0, f.nargs - f.ndefaults);
    return keys.every((k) => names.includes(k)) && required.every((r) => keys.includes(r));
  });
  return fits.find((f) => f.nargs === keys.length) ?? [...fits].sort((a, b) => a.nargs - b.nargs)[0];
}

export async function callFunction(tx: Tx, fn: string, args: unknown): Promise<Answer> {
  if (!isName(fn)) throw apiError(404, 'PGRST202', `Could not find the function public.${fn} in the schema cache`);
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw apiError(400, 'PGRST102', 'The arguments must be a JSON object');
  const keys = Object.keys(args).sort();
  const f = choose(await tx.query<Fn>(LOOKUP, [fn]), keys);
  if (!f) throw apiError(404, 'PGRST202', `Could not find the function public.${fn}(${keys.join(', ')}) in the schema cache`);

  const names = inputNames(f);
  const typeOf = (k: string) => f.types[names.indexOf(k)];
  const call = `public.${ident(fn)}(${keys.map((k) => `${ident(k)} := _a.${ident(k)}`).join(', ')})`;
  const argsRow = keys.length ? `json_to_record($1::json) as _a(${keys.map((k) => `${ident(k)} ${typeOf(k)}`).join(', ')})` : '';
  const from = argsRow && ` from ${argsRow}`;
  const params = keys.length ? [JSON.stringify(args)] : [];

  if (f.ret === 'void' && !f.set) {
    await tx.query(`select ${call}${from}`, params);
    return { status: 204 };
  }
  if (f.set) {
    const source = argsRow ? `${argsRow}, lateral ${call} as _r` : `${call} as _r`;
    const [row] = await tx.query<{ v: unknown }>(`select coalesce(json_agg(_r), '[]'::json) as v from ${source}`, params);
    return { status: 200, body: row.v };
  }
  const [row] = await tx.query<{ v: unknown }>(`select to_json(${call}) as v${from}`, params);
  return { status: 200, body: row?.v ?? null };
}
