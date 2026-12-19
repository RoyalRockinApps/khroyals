// Fail closed if a test accidentally tries to use a provider. In-memory PGlite reads files locally.
if (process.env.GITHUB_ACTIONS) throw new Error('Local agent tests only.');
const deny = () => { throw new Error('Network disabled in agent tests. Inject a local fixture.'); };
globalThis.fetch = deny;
globalThis.WebSocket = class { constructor() { deny(); } };
require('node:net').Socket.prototype.connect = deny;
