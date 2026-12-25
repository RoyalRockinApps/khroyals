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
  // Supabase keeps the sign-in in the phone's storage too: read from there without the network.
  const kept = { ...store, getItem: async key => (key === 'sign-in' ? uid && JSON.stringify(session()) : store.getItem(key)) };
  const imports = {
    '@react-native-async-storage/async-storage': kept,
    './client': { live: true, signInKey: 'sign-in', sb: () => ({ auth }) },
  };
  const home = fixture('src/homeSnapshot.ts', { ...imports, './api/client': imports['./client'], './api/offline': require('../../src/api/offline.ts'), react: require('react') });
  const api = fixture('src/api/session.ts', {
    ...imports, './mockApi': {}, '../homeSnapshot': home, './storage': { clearSignedUrls() {} },
    './mappers': {}, './oneSession': { deviceChoice: () => null, leaveScope: async () => 'global' }, './offline': require('../../src/api/offline.ts'),
  });
  function change(id) {
    uid = id;
    listener?.(id ? 'SIGNED_IN' : 'SIGNED_OUT', session());
  }
  return { home, api, store, scopes, change };
}
module.exports = { phone };
