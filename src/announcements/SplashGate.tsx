/**
 * Shows the splash page someone should see (`my_splash`) when they open the app, and again each time they come back
 * to it, until they close it (✕, Continue or its button, remembered on every device). Only for approved accounts
 * (`open`), one at a time, never on the car line's big screen, and never while a critical alert is up (the alert's
 * takeover is mounted after this one, and a splash page waits until the alert is over), nor for staff while the app
 * can't check with the school whether there's one (it shows once it can).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal } from 'react-native';
import { router, type Href } from 'expo-router';
import { alertsNow, refreshAlerts, useAlerts } from '../alerts/liveAlerts';
import { activeAlerts, alertsClear } from '../alerts/watch';
import { markSplash, mySplash, type Announcement } from '../api/connect';
import { SplashView } from './Splash';

export function SplashGate({ open, skip }: { open: boolean; skip?: boolean }) {
  const [splash, setSplash] = useState<Announcement | null>(null);
  const known = useAlerts();
  const alerting = activeAlerts(known).length > 0, clear = alertsClear(known);
  const heldBack = useRef(false);  // only because alerts couldn't be checked
  const showing = useRef<string | null>(null);

  const check = useCallback(async () => {
    if (!open || skip || showing.current) return;
    await refreshAlerts();
    if (!alertsClear(alertsNow())) { heldBack.current = activeAlerts(alertsNow()).length === 0; return; }
    const s = await mySplash().catch(() => null);
    if (!s || showing.current || activeAlerts(alertsNow()).length > 0) return;
    showing.current = s.id;
    setSplash(s);
    markSplash(s.id, 'seen').catch(() => {});
  }, [open, skip]);

  useEffect(() => { check(); }, [check]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') check(); });
    return () => sub.remove();
  }, [check]);
  // A critical alert puts a splash page away (it comes back next time, as it wasn't closed).
  useEffect(() => {
    if (alerting) { heldBack.current = false; showing.current = null; setSplash(null); }
  }, [alerting]);
  useEffect(() => {
    if (clear && heldBack.current) { heldBack.current = false; check(); }
  }, [clear, check]);

  const done = (action: 'closed' | 'tapped') => {
    const s = splash;
    if (!s) return;
    markSplash(s.id, action).catch(() => {});
    setSplash(null);
    showing.current = null;
    if (action === 'tapped' && s.link) router.push(s.link as Href);
  };

  return (
    <Modal visible={!!splash} animationType="fade" onRequestClose={() => done('closed')} statusBarTranslucent>
      {splash && <SplashView a={splash} onClose={() => done('closed')} onTap={() => done('tapped')} />}
    </Modal>
  );
}
