/**
 * The bits of Deno the Edge Functions use, so `npm run typecheck` checks them with the app's own TypeScript
 * (tsconfig.json here: each `npm:` import reads the types of the same version in node_modules). Not deployed.
 */
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

/** Ships without types; tests/edge-functions.test.ts signs a pass with it. */
declare module 'npm:node-forge@1.4.5' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const forge: any;
  export default forge;
}
