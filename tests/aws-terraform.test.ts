/**
 * aws/terraform: every school in schools/index.js is in each environment's settings with its app's name, the platform
 * Lambdas the Terraform zips are the ones build.mjs bundles, and no account's secrets are kept in the repo.
 * (`terraform validate` and `terraform test` run in aws/terraform with `npm run validate`; they need the terraform CLI.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const tf = join(root, 'aws', 'terraform');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SCHOOLS } = require(join(root, 'schools', 'index.js')) as { SCHOOLS: string[] };

const schoolsIn = (file: string) => [...readFileSync(file, 'utf8').matchAll(/\{\s*id\s*=\s*"([^"]+)",\s*name\s*=\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]);

test('each environment lists every school with its app name', () => {
  const want = SCHOOLS.map((id) => [id, JSON.parse(readFileSync(join(root, 'schools', id, 'app.json'), 'utf8')).expo.name]);
  for (const env of ['test', 'prod']) assert.deepEqual(schoolsIn(join(tf, 'platform', 'envs', `${env}.tfvars`)), want, env);
});

test('the Terraform zips exactly the Lambdas build.mjs bundles', () => {
  const built = /for \(const name of \[([^\]]+)\]\)/.exec(readFileSync(join(tf, 'build.mjs'), 'utf8'))![1].match(/'([^']+)'/g)!.map((s) => s.slice(1, -1));
  const zipped = /data "archive_file" "bundle" \{\s*for_each\s*=\s*toset\(\[([^\]]+)\]\)/.exec(readFileSync(join(tf, 'platform', 'lambdas.tf'), 'utf8'))![1]
    .match(/"([^"]+)"/g)!.map((s) => s.slice(1, -1));
  assert.deepEqual([...zipped].sort(), [...built].sort());
});

test('no passwords, keys or state in the Terraform', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (['.terraform', 'node_modules', 'dist'].includes(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full); else files.push(full);
    }
  };
  walk(tf);
  assert.ok(!files.some((f) => /\.tfstate|(?<!example)\.tfvars$/.test(f) && !/envs\/(test|prod)\.tfvars$/.test(f)), 'no state or private tfvars');
  for (const f of files.filter((x) => /\.(tf|tfvars|hcl)$/.test(x))) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /AKIA[0-9A-Z]{16}|master_password\s*=|secret_string\s*=|password\s*=\s*"/, f);
  }
});
