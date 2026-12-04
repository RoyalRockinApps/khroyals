/**
 * Live updates on AWS: the database pokes AppSync Events channels (realtime.poke in aws/db/compat.sql) and the app,
 * listening there, fetches again through the API. A poke carries no row data, so RLS still decides what anyone sees.
 * `channelsFor` is what the app's subscribeChanges (src/api/realtime.ts) will listen on.
 */

/** Tables poked per column instead of as a whole: the same list as realtime.routes in aws/db/compat.sql. */
export const ROUTES: Record<string, string> = {
  posts: 'group_id',
  board_items: 'board_id', board_posts: 'board_id', board_chat_messages: 'board_id',
  sport_bulletins: 'sport_id', sport_chat_messages: 'sport_id',
  notifications: 'user_id',
};

export const NAMESPACE = 'db';

/** /db/<table>[/<column>/<value>], dashes for underscores (AppSync Events allows letters, digits and dashes). */
export function channel(table: string, column?: string, value?: string): string {
  const base = `/${NAMESPACE}/${table.replace(/_/g, '-')}`;
  return column && value ? `${base}/${column.replace(/_/g, '-')}/${value}` : base;
}

/**
 * The channels one subscription (a table, maybe `column=eq.value`) listens on. Notifications are personal: a person
 * listens on their own channel and on the one for notifications to groups, roles or everyone.
 */
export function channelsFor(change: { table: string; filter?: string }, me: string | null): string[] {
  const route = ROUTES[change.table];
  if (change.filter) {
    const m = /^([a-z_]+)=eq\.([0-9A-Za-z-]+)$/.exec(change.filter);
    if (!m) throw new Error(`Live updates take only column=eq.value filters (${change.filter})`);
    if (route !== m[1]) throw new Error(`${change.table} isn't poked per ${m[1]}: add it to ROUTES and realtime.routes`);
    return [channel(change.table, m[1], m[2])];
  }
  if (route === 'user_id') return me ? [channel(change.table), channel(change.table, 'user_id', me)] : [channel(change.table)];
  if (route) throw new Error(`${change.table} is poked per ${route}: subscribe with a ${route}=eq.… filter`);
  return [channel(change.table)];
}
