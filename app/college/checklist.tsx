/**
 * Each grade's College & Career checklist (the counseling tools' gear; college.manage holders in an authenticator-verified
 * session): the steps 9th to 12th graders check off, in order, added, changed and removed here.
 */
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { collegePlan, deleteCollegeStep, errorText, live, saveCollegeStep, type CollegeStep } from '../../src/api/connect';
import { StepRow } from '../../src/college/parts';
import { GRADES } from '../../src/college/lists';
import { MfaGate } from '../../src/comms/MfaGate';
import { NAVY } from '../../src/sports/ui';
import { Button, C, Card, Field, H, Loading, P, ask, s } from '../../src/ui';

const oops = (e: unknown) => Alert.alert('Checklist', errorText(e));
const box = { minHeight: 70, fontSize: 16, color: C.ink, backgroundColor: C.bg, borderRadius: 12, borderWidth: 1, borderColor: C.outline, padding: 12,
  textAlignVertical: 'top' } as const;

export default function Checklist() {
  return (
    <>
      <Stack.Screen options={{ title: 'Checklist' }} />
      {live ? <MfaGate>{() => <Steps />}</MfaGate> : <Steps />}
    </>
  );
}

function Steps() {
  const [steps, setSteps] = useState<CollegeStep[] | null>(null);
  const [form, setForm] = useState<{ id: string | null; grade: number; title: string; details: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setSteps((await collegePlan(null))?.steps ?? []); } catch (e) { oops(e); setSteps((x) => x ?? []); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  if (!steps) return <Loading />;

  const run = (p: Promise<unknown>) => { setBusy(true); p.then(() => { setForm(null); load(); }).catch(oops).finally(() => setBusy(false)); };
  const set = (p: Partial<NonNullable<typeof form>>) => setForm((f) => (f ? { ...f, ...p } : f));

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <P muted>Each grade's steps, in order. Students check them off; their parents and you see how far they've come.</P>
      {form && (
        <Card style={{ gap: 10, borderColor: NAVY, borderWidth: 2 }}>
          <H>{form.id ? 'Change step' : 'New step'}</H>
          <View style={[s.row, { gap: 6 }]}>
            {GRADES.map((g) => (
              <Pressable key={g} onPress={() => set({ grade: g })} accessibilityRole="radio" accessibilityState={{ selected: form.grade === g }}
                style={{ flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 12, backgroundColor: form.grade === g ? NAVY : C.bg, borderWidth: 1, borderColor: C.outline }}>
                <Text style={{ fontWeight: '800', color: form.grade === g ? '#fff' : C.ink }}>{g}th</Text>
              </Pressable>
            ))}
          </View>
          <Field label="What to do" placeholder="Visit colleges" value={form.title} onChangeText={(title) => set({ title })} maxLength={120} />
          <Text style={{ fontWeight: '700', color: C.ink }}>More about it (optional)</Text>
          <TextInput value={form.details} onChangeText={(details) => set({ details })} multiline maxLength={500} style={box} accessibilityLabel="More about it" />
          <Button label={busy ? 'Saving…' : 'Save'} disabled={busy || !form.title.trim()} onPress={() => run(saveCollegeStep(form))} />
          {form.id && <Button label="Remove it" kind="ghost"
            onPress={() => ask('Remove this step?', 'Students who checked it off lose that check.', 'Remove', () => run(deleteCollegeStep(form.id!)))} />}
          <Button label="Cancel" kind="ghost" onPress={() => setForm(null)} />
        </Card>
      )}
      {GRADES.map((g) => (
        <View key={g} style={{ gap: 4 }}>
          <View style={[s.row, { gap: 8 }]}>
            <Text style={{ flex: 1, fontSize: 13, fontWeight: '800', letterSpacing: 1, color: NAVY }}>{g}TH GRADE</Text>
            <Text style={{ color: C.primary, fontWeight: '700' }} accessibilityRole="button" onPress={() => setForm({ id: null, grade: g, title: '', details: '' })}>+ Add</Text>
          </View>
          <Card style={{ gap: 0, paddingVertical: 6 }}>
            {steps.filter((x) => x.grade === g).map((st) => (
              <StepRow key={st.id} step={{ ...st, doneAt: null }} onPress={() => setForm({ id: st.id, grade: st.grade, title: st.title, details: st.details })} />
            ))}
            {!steps.some((x) => x.grade === g) && <P muted>No steps yet.</P>}
          </Card>
        </View>
      ))}
    </ScrollView>
  );
}
