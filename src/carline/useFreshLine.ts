/**
 * The car line for a screen (freshLine.ts), looked at again whenever the screen comes to the front, the app does, the
 * line changes, live updates come back, or someone else signs in. `load` and `empty` are fixed for the screen's life.
 */
import { useCallback, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { live, me, onAuthChange, session, subscribeCarline } from '../api/connect';
import { freshLine } from './freshLine';

export function useFreshLine<T extends object>(empty: T, load: (had: T | null, full: boolean) => Promise<Partial<T>>) {
  const [line] = useState(() => freshLine<T>({ account: () => me()?.id ?? null, empty, load }));
  const state = useSyncExternalStore(line.subscribe, line.state, line.state);
  useFocusEffect(useCallback(() => {
    if (!live) return;
    const look = () => { line.sync(); (me() ? line.refresh() : session().then(line.refresh, line.refresh)).catch(() => {}); };
    line.run(true);
    look();
    const offLine = subscribeCarline(look, line.connection);
    // Also told each time the sign-in renews itself, which changes nothing here.
    const offAuth = onAuthChange(() => { if (line.sync() || !line.state().data) look(); });
    const app = AppState.addEventListener('change', (st) => { if (st === 'active') look(); });
    return () => { offLine(); offAuth(); app.remove(); line.run(false); };
  }, [line]));
  return { ...state, refresh: line.refresh, changed: line.changed };
}
