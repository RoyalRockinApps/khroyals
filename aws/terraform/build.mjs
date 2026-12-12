/**
 * Bundles the Lambdas (aws/lambda/*.ts) into dist/<name>/index.js, one file each with node-postgres inside, for the
 * Terraform to zip and upload (platform/lambdas.tf). The migration Lambda also carries the SQL it runs: the compatibility layer, the shared migrations
 * and each school's own (dist/migrate/sql/).
 */
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const dist = join(here, 'dist');

rmSync(dist, { recursive: true, force: true });

for (const name of ['api', 'scheduler', 'cognito', 'migrate']) {
  await build({
    entryPoints: [join(root, 'aws', 'lambda', `${name}.ts`)],
    outfile: join(dist, name, 'index.js'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    sourcemap: true,
    // The Lambda runtime has the AWS SDK; pg's optional native binding isn't used.
    external: ['@aws-sdk/*', 'pg-native'],
    nodePaths: [join(here, 'node_modules')],
    logLevel: 'warning',
  });
}

const sql = join(dist, 'migrate', 'sql');
/** @param {string} f */
const sqlOnly = (f) => statSync(f).isDirectory() || f.endsWith('.sql');
mkdirSync(join(sql, 'migrations'), { recursive: true });
cpSync(join(root, 'aws', 'db', 'compat.sql'), join(sql, 'compat.sql'));
cpSync(join(root, 'supabase', 'migrations'), join(sql, 'migrations'), { recursive: true, filter: sqlOnly });
const schools = join(root, 'supabase', 'schools');
if (existsSync(schools)) {
  for (const id of readdirSync(schools)) cpSync(join(schools, id), join(sql, 'schools', id), { recursive: true, filter: sqlOnly });
}
console.log(`Bundled the Lambdas into ${dist}`);
