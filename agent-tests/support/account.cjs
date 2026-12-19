const { fixture, memoryStore } = require('./fixture.cjs');

function phone(store = memoryStore()) {
  let uid = 'family-a';
  let listener;
  const scopes = [];
  const session = () => uid ? { user: { id: uid } } : null;
  const auth = {
    getSession: async () => ({ data: { session: session() } }),
    onAuthStateChange: cb => {
      listener = cb;
      return { data: { subscription: { unsubscribe() { listener = null; } } } };
    },
    signOut: async options => { scopes.push(options?.scope ?? 'default'); uid = null; return {}; },
  };
  const imports = {
    '@react-native-async-storage/async-storage': store,
    './client': { live: true, sb: () => ({ auth }) },
  };
  const home = fixture('src/homeSnapshot.ts', { ...imports, './api/client': imports['./client'], react: require('react') });
  const api = fixture('src/api/session.ts', {
    ...imports, './mockApi': {}, '../homeSnapshot': home, './storage': { clearSignedUrls() {} },
    './mappers': {}, './oneSession': {},
  });
  function change(id) {
    uid = id;
    listener?.(id ? 'SIGNED_IN' : 'SIGNED_OUT', session());
  }
  return { home, api, store, scopes, change };
}
module.exports = { phone };
