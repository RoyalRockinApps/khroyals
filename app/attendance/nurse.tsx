/**
 * School nurse (Hall Pass → the header gear), for the office (people.family or checkin.manage, behind the authenticator
 * check): every teacher and staff member, with a switch for whether they're the school nurse. A hall pass to the nurse
 * asks the teacher why the student is going (src/hallPass/nurse.ts), and the nurse is offered first on New hall pass.
 */
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Switch, Text, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { ROLE_LABELS, errorText, nurseChoices, setNurse, type NurseChoice } from '../../src/api/connect';
import { MfaGate } from '../../src/comms/MfaGate';
import { C, Card, Loading, P, s } from '../../src/ui';

export default function SchoolNurseScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'School nurse' }} />
      <MfaGate>{(access) => ['people.family', 'checkin.manage'].some((x) => access.permissions.includes(x))
        ? <NurseList />
        : <View style={[s.screen, s.pad]}><P>Choosing the school nurse is for the front office.</P></View>}
      </MfaGate>
    </>
  );
}

function NurseList() {
  const [people, setPeople] = useState<NurseChoice[] | null>(null);
  const load = useCallback(() => { nurseChoices().then(setPeople).catch((e) => { setPeople([]); Alert.alert('School nurse', errorText(e)); }); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!people) return <Loading />;

  const flip = async (p: NurseChoice) => {
    setPeople(people.map((x) => (x.id === p.id ? { ...x, on: !p.on } : x)));
    try { await setNurse(p.id, !p.on); } catch (e) { Alert.alert('School nurse', errorText(e)); load(); }
  };
  const on = people.filter((p) => p.on);
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <P muted>
        {on.length ? `${on.map((p) => p.name).join(', ')} ${on.length === 1 ? 'is' : 'are'} marked as the school nurse.` : 'Nobody is marked as the school nurse yet.'}
        {' '}When a teacher sends a student to the nurse on a hall pass, the app asks why (headache, head bump…), and the nurse sees it before the student walks in.
      </P>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        {people.map((p, i) => (
          <View key={p.id} style={[s.row, { gap: 10, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{p.name}</Text>
              <Text style={{ color: C.muted }}>{ROLE_LABELS[p.role as keyof typeof ROLE_LABELS] ?? p.role}</Text>
            </View>
            <Switch value={p.on} onValueChange={() => flip(p)} accessibilityLabel={`${p.name} is the school nurse`} />
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}
