// Stands in for Supabase's Management API and a project's functions while a test runs scripts/supabase_setup.mjs
// (node --import this file). PRETEND says what's wrong: { off: [functions not switched on], boot: [ones that never start] }.
const { off = [], boot = [] } = JSON.parse(process.env.PRETEND ?? '{}');
const functions = new Set(), answer = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const wait = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => wait(fn, Math.min(ms, 1), ...rest);
globalThis.fetch = async (address, init = {}) => {
  const url = new URL(address), sql = init.body && url.pathname.endsWith('/database/query') ? JSON.parse(init.body).query : null;
  console.log(`> ${init.method ?? 'GET'} ${url.host}${url.pathname}${url.search}`);
  if (sql !== null) return answer(sql.includes('select name from app.applied_migrations') ? [] : sql.includes('app.brand') ? [{ name: 'Test' }] : []);
  if (url.pathname.endsWith('/functions/deploy')) { functions.add(url.searchParams.get('slug')); return answer({}); }
  if (url.pathname.endsWith('/functions')) return answer([...functions].map((slug) => ({ slug, status: off.includes(slug) ? 'REMOVED' : 'ACTIVE' })));
  if (url.pathname.startsWith('/functions/v1/')) {
    const slug = url.pathname.split('/').pop();
    return boot.includes(slug) ? answer({ code: 'BOOT_ERROR', message: 'Worker failed to boot' }, 503) : answer(slug === 'calendar-feed' ? 'Not found' : 'ok', slug === 'calendar-feed' ? 404 : 200);
  }
  return answer({});
};
