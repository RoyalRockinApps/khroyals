/**
 * The platform on AWS, as code (aws/README.md). One stack: the shared pieces (network, the Aurora cluster and its
 * proxy, the API, the scheduler and the migration Lambda), and for each school its own user pool, sign-in trigger,
 * file bucket and live-update API. A school's database is made by the migration Lambda, not here.
 *
 * Not deployed yet. Before the first deploy: an AWS account, `cdk bootstrap`, and the open choices in the README
 * (NAT gateway vs VPC endpoints, RDS Proxy vs the Data API, SES for sign-in emails).
 */
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import { join } from 'node:path';

export type SchoolConfig = {
  /** The school's folder in schools/ ('khroyals', 'wca'): its API path and its resources' prefix. */
  id: string;
  /** The app's name, shown by authenticator apps. */
  name: string;
  /** Sends sign-in codes from this address through SES (a verified domain); Cognito's own sender until it's set. */
  sesFrom?: string;
};

export type PlatformProps = StackProps & {
  schools: SchoolConfig[];
  /** The web app's origin (uploads go straight from it to S3, so its bucket allows it). */
  webOrigin: string;
  /** Where the bundled Lambdas are (aws/infra/build.mjs). */
  dist: string;
};

const DB_USER = 'school_api';

export class PlatformStack extends Stack {
  constructor(scope: Construct, id: string, props: PlatformProps) {
    super(scope, id, props);

    // --- Network and database --------------------------------------------------------------------------------------
    const vpc = new ec2.Vpc(this, 'Network', {
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC },
        { name: 'apps', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
        { name: 'data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      ],
    });

    const cluster = new rds.DatabaseCluster(this, 'Database', {
      engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_17_9 }),
      writer: rds.ClusterInstance.serverlessV2('writer'),
      serverlessV2MinCapacity: 0.5,
      serverlessV2MaxCapacity: 16,
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      credentials: rds.Credentials.fromGeneratedSecret('platform_admin'),
      iamAuthentication: true,
      storageEncrypted: true,
      backup: { retention: Duration.days(14), preferredWindow: '07:00-08:00' },
      cloudwatchLogsExports: ['postgresql'],
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
    });

    // The API's database user: RDS Proxy signs in with this secret; the Lambdas sign in to the proxy with IAM.
    const apiUser = new rds.DatabaseSecret(this, 'ApiUser', { username: DB_USER });
    const proxy = cluster.addProxy('Proxy', {
      secrets: [apiUser],
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      iamAuth: true,
      requireTLS: true,
      borrowTimeout: Duration.seconds(10),
    });

    // --- Lambdas -----------------------------------------------------------------------------------------------
    const env = {
      DB_PROXY_HOST: proxy.endpoint,
      DB_USER,
      // Amazon's certificate authorities (RDS), which Node doesn't trust by default.
      NODE_EXTRA_CA_CERTS: '/var/runtime/ca-cert.pem',
      NODE_OPTIONS: '--enable-source-maps',
    };
    /** A Lambda from dist/<bundle>, in the VPC, with its own log group (kept three months). */
    const fn = (id: string, bundle: string, o: { memorySize: number; timeout: Duration; environment?: Record<string, string> }) =>
      new lambda.Function(this, id, {
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64,
        handler: 'index.handler',
        code: lambda.Code.fromAsset(join(props.dist, bundle)),
        vpc,
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
        logGroup: new logs.LogGroup(this, `${id}Logs`, { retention: logs.RetentionDays.THREE_MONTHS, removalPolicy: RemovalPolicy.DESTROY }),
        memorySize: o.memorySize,
        timeout: o.timeout,
        environment: { ...env, ...o.environment },
      });
    /** Signs in to the proxy as the API's user with its IAM role. */
    const reachProxy = (f: lambda.Function) => {
      proxy.grantConnect(f, DB_USER);
      proxy.connections.allowFrom(f, ec2.Port.tcp(5432));
    };

    const api = fn('Api', 'api', { memorySize: 1024, timeout: Duration.seconds(29) });
    const scheduler = fn('Scheduler', 'scheduler', { memorySize: 512, timeout: Duration.seconds(55) });
    const migrate = fn('Migrate', 'migrate', {
      memorySize: 1024, timeout: Duration.minutes(15),
      environment: { DB_ADMIN_SECRET_ARN: cluster.secret!.secretArn, DB_API_SECRET_ARN: apiUser.secretArn, DB_WRITER_HOST: cluster.clusterEndpoint.hostname },
    });
    reachProxy(api);
    reachProxy(scheduler);
    cluster.secret!.grantRead(migrate);
    apiUser.grantRead(migrate);
    cluster.connections.allowDefaultPortFrom(migrate);
    cluster.connections.allowDefaultPortFrom(proxy);

    // Every minute: each school's due jobs, then its outbox (pg_cron's work on Supabase).
    new events.Rule(this, 'EveryMinute', { schedule: events.Schedule.rate(Duration.minutes(1)), targets: [new targets.LambdaFunction(scheduler)] });

    const http = new apigw.HttpApi(this, 'Http', { apiName: 'school-apps', description: 'The school apps\' API: /<school>/rest/v1/…' });
    http.addRoutes({ path: '/{proxy+}', methods: [apigw.HttpMethod.ANY], integration: new HttpLambdaIntegration('ApiIntegration', api) });
    const stage = http.defaultStage?.node.defaultChild as apigw.CfnStage | undefined;
    stage?.addPropertyOverride('DefaultRouteSettings', { ThrottlingBurstLimit: 2000, ThrottlingRateLimit: 1000 });

    // --- Each school's own pieces ------------------------------------------------------------------------------
    const schools: Record<string, unknown>[] = [];
    for (const school of props.schools) {
      const database = school.id.replace(/[^a-z0-9]/g, '_');
      const prefix = school.id.charAt(0).toUpperCase() + school.id.slice(1);

      const trigger = fn(`${prefix}SignIn`, 'cognito', {
        memorySize: 256, timeout: Duration.seconds(5), environment: { SCHOOL_ID: school.id, SCHOOL_DATABASE: database },
      });
      reachProxy(trigger);

      const pool = new cognito.UserPool(this, `${prefix}People`, {
        userPoolName: `${school.id}-people`,
        featurePlan: cognito.FeaturePlan.ESSENTIALS,
        // Passwordless: a code by email (Cognito requires the password factor to stay listed; nobody gets one).
        signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
        selfSignUpEnabled: true,
        signInAliases: { email: true },
        autoVerify: { email: true },
        standardAttributes: { email: { required: true, mutable: true }, givenName: { required: false, mutable: true }, familyName: { required: false, mutable: true } },
        accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
        email: school.sesFrom ? cognito.UserPoolEmail.withSES({ fromEmail: school.sesFrom, fromName: school.name, sesRegion: this.region }) : undefined,
        lambdaTriggers: { preTokenGeneration: trigger },
        deletionProtection: true,
        removalPolicy: RemovalPolicy.RETAIN,
      });
      const client = pool.addClient('App', {
        authFlows: { user: true },
        generateSecret: false,
        preventUserExistenceErrors: true,
        accessTokenValidity: Duration.hours(1),
        idTokenValidity: Duration.hours(1),
        refreshTokenValidity: Duration.days(365),
        enableTokenRevocation: true,
      });

      const bucket = new s3.Bucket(this, `${prefix}Files`, {
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        encryption: s3.BucketEncryption.S3_MANAGED,
        enforceSSL: true,
        versioned: true,
        lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30) }],
        cors: [{ allowedMethods: [s3.HttpMethods.POST, s3.HttpMethods.GET], allowedOrigins: [props.webOrigin], allowedHeaders: ['*'], maxAge: 3000 }],
        removalPolicy: RemovalPolicy.RETAIN,
      });
      bucket.grantReadWrite(api);
      bucket.grantDelete(api);
      bucket.grantDelete(scheduler);

      // Live updates: the app listens with its Cognito sign-in; only the platform's Lambdas publish.
      const live = new appsync.EventApi(this, `${prefix}Live`, {
        apiName: `${school.id}-live`,
        authorizationConfig: {
          authProviders: [
            { authorizationType: appsync.AppSyncAuthorizationType.USER_POOL, cognitoConfig: { userPool: pool } },
            { authorizationType: appsync.AppSyncAuthorizationType.IAM },
          ],
          connectionAuthModeTypes: [appsync.AppSyncAuthorizationType.USER_POOL, appsync.AppSyncAuthorizationType.IAM],
          defaultPublishAuthModeTypes: [appsync.AppSyncAuthorizationType.IAM],
          defaultSubscribeAuthModeTypes: [appsync.AppSyncAuthorizationType.USER_POOL],
        },
      });
      live.addChannelNamespace('Db', {
        channelNamespaceName: 'db',
        authorizationConfig: {
          publishAuthModeTypes: [appsync.AppSyncAuthorizationType.IAM],
          subscribeAuthModeTypes: [appsync.AppSyncAuthorizationType.USER_POOL],
        },
      });
      live.grantPublish(api);
      live.grantPublish(scheduler);

      // Deleted accounts take their Cognito user with them (the outbox's login.delete).
      pool.grant(api, 'cognito-idp:AdminDeleteUser');
      pool.grant(scheduler, 'cognito-idp:AdminDeleteUser');

      schools.push({
        id: school.id, name: school.name, database, userPoolId: pool.userPoolId, clientIds: [client.userPoolClientId],
        bucket: bucket.bucketName, eventsHost: live.httpDns, origins: [props.webOrigin],
      });

      new CfnOutput(this, `${prefix}UserPool`, { value: pool.userPoolId });
      new CfnOutput(this, `${prefix}AppClient`, { value: client.userPoolClientId });
      new CfnOutput(this, `${prefix}LiveRealtime`, { value: live.realtimeDns });
    }

    const schoolsJson = this.toJsonString(schools);
    for (const f of [api, scheduler, migrate]) f.addEnvironment('SCHOOLS', schoolsJson);
    // The school's own Lambdas (send-push, send-email, …: not ported yet) are named <school>-<function>.
    for (const f of [api, scheduler]) {
      f.addToRolePolicy(new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: props.schools.map((s) => `arn:${this.partition}:lambda:${this.region}:${this.account}:function:${s.id}-*`),
      }));
    }

    new CfnOutput(this, 'ApiUrl', { value: http.apiEndpoint });
    new CfnOutput(this, 'MigrateFunction', { value: migrate.functionName });
  }
}
