/**
 * The CDK app: one platform stack for every school in schools/index.js (its app name from schools/<id>/app.json).
 * `npm run synth` here writes the CloudFormation template to cdk.out/ without touching AWS.
 */
import { App } from 'aws-cdk-lib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PlatformStack, type SchoolConfig } from '../lib/platform-stack';

const root = join(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SCHOOLS } = require(join(root, 'schools', 'index.js')) as { SCHOOLS: string[] };

const schools: SchoolConfig[] = SCHOOLS.map((id) => {
  const app = JSON.parse(readFileSync(join(root, 'schools', id, 'app.json'), 'utf8')) as { expo: { name: string } };
  return { id, name: app.expo.name };
});

const app = new App();
const region = (app.node.tryGetContext('region') as string | undefined) ?? 'us-east-1';
new PlatformStack(app, 'SchoolAppsPlatform', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region },
  description: 'The school apps: database, API, sign-in, files and live updates for every school.',
  schools,
  webOrigin: (app.node.tryGetContext('webOrigin') as string | undefined) ?? 'https://royalrockinapps.github.io',
  dist: join(__dirname, '..', 'dist'),
});
app.synth();
