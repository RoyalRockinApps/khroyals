/**
 * Profile → Emergency alerts (staff): can critical alerts ring on this phone, and the settings that make them. Only a push
 * reaches a phone with the app in the background or closed, so it says so plainly until the school has confirmed this
 * phone for its pushes (`pushRegistered`), and why (`pushTrouble`: the last try failed; `pushConfigured`: this build has no
 * Expo project id yet). In a web
 * browser (no pushes) it asks to allow the browser's notifications instead (webAlert.ts).
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform, Text } from 'react-native';
import { enablePush, onPushChange, pushConfigured, pushRegistered, pushTrouble } from '../comms/push';
import { C, Card, H, P } from '../ui';
import { alertReadiness, openDndAccess, type AlertReadiness } from './loudness';
import { askWebNotify, webNotifyPermission, type WebNotifyPermission } from './webAlert';
import { SCHOOL } from '../school';

const Line = ({ ok, children }: { ok: boolean; children: string }) => (
  <Text style={{ color: C.ink }}>{ok ? '✅' : '⚠️'} {children}</Text>
);
const Action = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <Text style={{ color: C.primary, fontWeight: '700' }} accessibilityRole="button" onPress={onPress}>{label}</Text>
);

export function EmergencyAlertsCard() {
  return Platform.OS === 'web' ? <BrowserAlertsCard /> : <PhoneAlertsCard />;
}

/** In a web browser: alerts reach this tab only while it's open; the browser's notifications pop them up from other tabs. */
function BrowserAlertsCard() {
  const [perm, setPerm] = useState<WebNotifyPermission>(webNotifyPermission());
  return (
    <Card>
      <H>Emergency alerts in this browser</H>
      <P muted>While {SCHOOL.appName} is open in a tab, a critical alert covers the page, beeps and flashes the tab. With the tab
        closed, alerts only reach the app on your phone.</P>
      <Line ok={perm === 'granted'}>{perm === 'granted' ? 'Pops up even when you\'re in another tab or app'
        : perm === 'unsupported' ? 'This browser can\'t show notifications'
        : perm === 'denied' ? 'Notifications are blocked for this site' : 'Only shows on this page'}</Line>
      {perm === 'default' && <Action label="Allow notifications" onPress={() => { askWebNotify().then(setPerm); }} />}
      {perm === 'denied' && <P muted>Allow notifications for this site in the browser's site settings (the icon left of the address), then reload.</P>}
    </Card>
  );
}

function PhoneAlertsCard() {
  const [ready, setReady] = useState<AlertReadiness | null>(null);
  const confirmed = useSyncExternalStore(onPushChange, pushRegistered);
  const trouble = useSyncExternalStore(onPushChange, pushTrouble);
  const check = useCallback(() => { alertReadiness().then(setReady).catch(() => {}); }, []);
  const setUp = () => enablePush({ critical: true }).then(check, check);
  useEffect(() => {
    check();
    // Back from the phone's settings: see what changed.
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => sub.remove();
  }, [check]);
  if (!ready) return null;
  const android = Platform.OS === 'android';
  const registered = confirmed && ready.allowed;

  return (
    <Card>
      <H>Emergency alerts</H>
      <P muted>{registered
        ? 'Lockdowns, severe weather and other emergencies from the school pop up on this phone even when the app is closed or the phone is locked, and you can\'t turn them off in the app.'
        : 'Lockdowns, severe weather and other emergencies from the school fill the screen while the app is open. To pop up with the app closed or the phone locked, this phone has to get the school\'s pushes.'}</P>
      <Line ok={ready.allowed}>{ready.allowed ? 'Notifications are allowed' : `Notifications are off for ${SCHOOL.appName}`}</Line>
      {!ready.allowed && <Action label="Turn on notifications" onPress={setUp} />}
      {!ready.allowed && <Action label="Open phone settings" onPress={() => Linking.openSettings()} />}
      <Line ok={registered}>{registered ? 'Gets alerts with the app closed'
        : trouble ? 'Couldn\'t set up this phone for alerts' : pushConfigured() ? 'Not getting alerts with the app closed yet' : 'This version of the app can\'t get alerts with the app closed yet'}</Line>
      {!registered && !!trouble && <P muted>{`${trouble} The app keeps trying. Until then, an alert rings here only while the app is open.`}</P>}
      {!registered && ready.allowed && pushConfigured() && <Action label={trouble ? 'Try again now' : 'Set up this phone for alerts'} onPress={setUp} />}
      {!registered && !pushConfigured() && <P muted>The school is setting up its pushes; an app update will turn this on. Until then, alerts only pop up while the app is open.</P>}
      {android ? (
        <>
          <Line ok>Ring at alarm volume, even on silent or vibrate</Line>
          <Line ok={ready.ringsThroughDnd}>{ready.ringsThroughDnd ? 'Ring through Do Not Disturb' : 'Silenced by Do Not Disturb'}</Line>
          {ready.allowed && !ready.ringsThroughDnd && (
            <>
              <Action label="Let alerts ring through Do Not Disturb" onPress={openDndAccess} />
              <P muted>Turn on Do Not Disturb access for {SCHOOL.appName}, then come back.</P>
            </>
          )}
        </>
      ) : (
        <>
          <Line ok={ready.allowed}>Break through Focus modes (Time Sensitive)</Line>
          <Line ok={ready.ringsThroughDnd}>{ready.ringsThroughDnd ? 'Ring even on silent' : 'Not on silent: needs Apple\'s approval for the school, then Critical Alerts allowed in Settings'}</Line>
          {ready.allowed && <P muted>In Settings → Notifications → {SCHOOL.appName}, keep Time Sensitive Notifications on.</P>}
        </>
      )}
    </Card>
  );
}
