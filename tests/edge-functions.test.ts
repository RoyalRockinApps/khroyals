/**
 * Every Edge Function in supabase/functions is type-checked before it can go live, deployed for each school, and built
 * from fixed versions. The Wallet pass signer is run for real here, since nothing else does before a school sets it up.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { unzipSync } from 'fflate';
import * as wallet from '../supabase/functions/tickets/wallet';
import { SCHOOLS } from '../schools/index.js';
import { PASS_IMAGES } from '../supabase/functions/tickets/images';

const ROOT = join(__dirname, '..'), DIR = join(ROOT, 'supabase/functions');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');
const slugs = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules').map((d) => d.name).sort();
const sources = slugs.flatMap((slug) => readdirSync(join(DIR, slug)).filter((f) => f.endsWith('.ts')).map((f) => ({ file: `${slug}/${f}`, text: read('supabase/functions', slug, f) })));

test('every function is deployed, and every one deployed is here', () => {
  const deployed = [...read('scripts/supabase_setup.mjs').matchAll(/deployFunction\('([\w-]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(deployed, slugs);
});

test('a type error in any of them stops a deploy: npm run typecheck reads every file, and the deploy runs it first', () => {
  const { config } = ts.readConfigFile(join(DIR, 'tsconfig.json'), ts.sys.readFile);
  const checked = ts.parseJsonConfigFileContent(config, ts.sys, DIR);
  assert.equal(checked.options.strict, true);
  for (const { file } of sources) assert.ok(checked.fileNames.includes(join(DIR, file)), file);
  assert.match(JSON.parse(read('package.json')).scripts.typecheck, /&& tsc --noEmit -p supabase\/functions$/);
  const deploy = read('.github/workflows/supabase.yml');
  assert.ok(deploy.indexOf('npm run typecheck') > 0 && deploy.indexOf('npm run typecheck') < deploy.indexOf('supabase_setup.mjs --deploy'));
});

test('each school tells its functions its own addresses: the app link and the web app', () => {
  const setup = read('scripts/supabase_setup.mjs');
  const base = /const WEB_APP = `([^$]+)\$\{app\.experiments\.baseUrl\}`/.exec(setup)![1];
  assert.ok(setup.indexOf('await setAddresses()') < setup.indexOf("deployFunction('tickets'"), 'before the function that needs them');
  assert.match(setup, /name: 'WEB_APP', value: WEB_APP \}, \{ name: 'APP_SCHEME', value: app\.scheme/);
  const seen = SCHOOLS.map((id) => {
    const app = JSON.parse(read('schools', id, 'app.json')).expo;
    assert.equal(`${base}${app.experiments.baseUrl}/`, /webApp: '([^']+)'/.exec(read('schools', id, 'school.ts'))![1], id);
    return app.scheme;
  });
  assert.equal(new Set(seen).size, SCHOOLS.length, 'no two schools share an app link');
});

test('their packages are fixed versions, the same ones the checks here ran with', () => {
  const lock = JSON.parse(read('package-lock.json')).packages;
  const uses = sources.flatMap(({ file, text }) => [...text.matchAll(/from '([^'.][^']*)'/g)].map((m) => ({ file, spec: m[1] })));
  assert.ok(uses.length >= slugs.length);
  for (const { file, spec } of uses) {
    const m = /^npm:((?:@[\w-]+\/)?[\w-]+)@(\d+\.\d+\.\d+)$/.exec(spec);
    assert.ok(m, `${file} imports ${spec}: give an npm package and its exact version`);
    assert.equal(m[2], lock[`node_modules/${m[1]}`]?.version, `${file}: ${m[1]} differs from package-lock.json`);
  }
});

test('an Apple Wallet pass is zipped with a signature that openssl accepts', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const forge = require('node-forge');
  const made = (cn: string) => {
    const keys = forge.pki.rsa.generateKeyPair(1024), cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey; cert.serialNumber = '01';
    cert.validity.notBefore = new Date(Date.now() - 86_400_000); cert.validity.notAfter = new Date(Date.now() + 86_400_000);
    cert.setSubject([{ name: 'commonName', value: cn }]); cert.setIssuer([{ name: 'commonName', value: cn }]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    return { cert: forge.pki.certificateToPem(cert) as string, key: keys.privateKey };
  };
  const pass = made('Made-up pass'), apple = made('Made-up Apple');
  const { outputText } = ts.transpileModule(read('supabase/functions/tickets/pkpass.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const exports = {} as { makePkpass(pass: object, cert: { certPem: string; keyPem: string; keyPassword?: string; wwdrPem: string }): Promise<Uint8Array> };
  const load = (name: string) => name.startsWith('npm:') ? require(name.slice(4).replace(/@[\d.]+$/, '')) : name === './images.ts' ? { PASS_IMAGES } : wallet;
  new Function('exports', 'require', outputText)(exports, load);

  for (const keyPassword of [undefined, 'made-up']) {
    const keyPem = keyPassword ? forge.pki.encryptRsaPrivateKey(pass.key, keyPassword) : forge.pki.privateKeyToPem(pass.key);
    const files = unzipSync(await exports.makePkpass({ serialNumber: 'x' }, { certPem: pass.cert, keyPem, keyPassword, wwdrPem: apple.cert }));
    assert.deepEqual(Object.keys(files).sort(), [...Object.keys(PASS_IMAGES), 'manifest.json', 'pass.json', 'signature'].sort());
    const dir = mkdtempSync(join(tmpdir(), 'pass-'));
    try {
      writeFileSync(join(dir, 's'), files.signature); writeFileSync(join(dir, 'm'), files['manifest.json']); writeFileSync(join(dir, 'c'), pass.cert);
      const out = execFileSync('openssl', ['smime', '-verify', '-binary', '-inform', 'DER', '-in', 's', '-content', 'm', '-noverify', '-certfile', 'c'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
      assert.equal(out.toString(), Buffer.from(files['manifest.json']).toString());
      assert.equal(JSON.parse(out.toString())['pass.json'], (await wallet.manifestFor({ 'pass.json': files['pass.json'] }))['pass.json']);
    } finally { rmSync(dir, { recursive: true }); }
  }
});
