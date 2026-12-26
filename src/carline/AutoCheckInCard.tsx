/** Opt-in switch for automatic car line check-in (parents, on phones). */
import { useEffect, useState } from 'react';
import { Alert, Linking, Switch, Text, View } from 'react-native';
import { carlineConfig, type CarlineConfig } from '../api/connect';
import { C, Card, P, s } from '../ui';
import { autoCheckInEnabled, autoCheckInSupported, disableAutoCheckIn, enableAutoCheckIn, refreshAutoCheckIn } from './autoCheckIn';
import { hoursLabel } from './format';
import { backgroundLocationNotice } from './locationNotice';
import { SCHOOL } from '../school';

export function AutoCheckInCard() {
  const [on, setOn] = useState<boolean | null>(null);
  const [cfg, setCfg] = useState<CarlineConfig | null>(null);
  const [problem, setProblem] = useState<{ text: string; settings: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!autoCheckInSupported) return;
    autoCheckInEnabled().then(setOn);
    carlineConfig().then(setCfg).catch(() => {});
    refreshAutoCheckIn();
  }, []);
  if (!autoCheckInSupported || on === null) return null;

  // Google Play: say what background location is for, in the app, before the phone asks for "Allow all the time".
  const askFirst = () => new Promise<boolean>((done) => {
    const n = backgroundLocationNotice(SCHOOL.appName);
    Alert.alert(n.title, n.body, [
      { text: n.cancel, style: 'cancel', onPress: () => done(false) },
      { text: n.ok, onPress: () => done(true) },
    ], { cancelable: true, onDismiss: () => done(false) });
  });

  const toggle = async (want: boolean) => {
    if (want && !(await askFirst())) return;
    setBusy(true); setProblem(null);
    try {
      if (want) {
        const why = await enableAutoCheckIn();
        if (why) { setProblem({ text: why, settings: true }); return; }
      } else {
        await disableAutoCheckIn();
      }
      setOn(want);
    } catch (e: any) {
      console.warn('Automatic check-in', e?.message ?? e);
      setProblem({ text: `Automatic check-in couldn't start on this phone. Update ${SCHOOL.appName} and try again, or tap I'm here when you arrive.`, settings: false });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={s.row}>
        <Text style={{ flex: 1, fontSize: 16, fontWeight: '700', color: C.ink }}>Check in automatically</Text>
        <Switch value={on} disabled={busy} onValueChange={toggle} trackColor={{ true: C.primary, false: C.outline }} accessibilityLabel="Check in automatically" />
      </View>
      <P muted>
        When you arrive at the car line on a school day{cfg ? ` (${hoursLabel(cfg.start, cfg.end)})` : ''}, we check in your
        children and send you a notification you can cancel. This uses your location in the background, even when the app
        is closed: your phone watches for the car line itself, and only on arrival sends your location once to confirm
        you're there. It isn't kept or tracked.
      </P>
      {problem && (
        <>
          <P>{problem.text}</P>
          {problem.settings && <Text accessibilityRole="button" style={{ color: C.primary, fontWeight: '700' }} onPress={() => Linking.openSettings()}>Open Settings</Text>}
        </>
      )}
    </Card>
  );
}
