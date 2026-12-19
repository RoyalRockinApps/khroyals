#!/usr/bin/env node
// Only explicit invocations of this local runner discover these specs.
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.env.GITHUB_ACTIONS) {
  console.error('Agent checks are local only. No checks started.');
  process.exit(2);
}
const flags = process.argv.slice(2);
const all = readdirSync(__dirname).filter(f => f.endsWith('.spec.cjs')).sort();
const names = all.map(f => f.slice(0, -'.spec.cjs'.length));
const requested = flags.filter(f => f !== '--strict');
if (flags.includes('--help') || !all.length || requested.some(f => !names.includes(f))) {
  console.log('node agent-tests/run.cjs [--strict] [suite ...]\nSuites:', names.join(', '));
  process.exit(flags.includes('--help') ? 0 : 2);
}
const selected = all.filter((_, i) => !requested.length || requested.includes(names[i]));
// Keep proxy settings, provider keys, saved sign-ins and local backend overrides out of the children.
const env = { TZ: 'UTC', AGENT_STRICT: flags.includes('--strict') ? '1' : '0' };
for (const k of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
  if (process.env[k]) env[k] = process.env[k];
}
const result = spawnSync(process.execPath, [
  '--require', './agent-tests/support/offline.cjs', '--import', 'tsx',
  '--test', '--test-concurrency=2', '--test-timeout=90000', '--test-reporter=spec',
  ...selected.map(f => join('agent-tests', f)),
], { cwd: join(__dirname, '..'), env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
