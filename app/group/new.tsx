/**
 * New Connect group. Built to fit one screen: the name and emoji on top, then one part at a time behind pinned tabs
 * (People: who's added automatically; Style; Access; Who can…; Moderation), and Create pinned at the bottom.
 */
import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { createGroup, errorText } from '../../src/api/connect';
import { defaultSettings, MODE_LABELS } from '../../src/comms/presets';
import { SettingsForm, SettingsTabs, type SettingsTab } from '../../src/comms/SettingsForm';
import { GRADES } from '../../src/comms/grades';
import type { AssignmentRule, Group, SchoolRole } from '../../src/comms/types';
import { Button, C, Card, P, s } from '../../src/ui';

const ROLES: [SchoolRole, string][] = [['student', 'Students'], ['parent', 'Parents'], ['teacher', 'Teachers'], ['staff', 'Staff']];
type Tab = 'people' | SettingsTab;

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label}
      style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? C.primary : C.outline, backgroundColor: on ? C.primary : '#fff' }}>
      <Text style={{ color: on ? '#fff' : C.ink, fontWeight: '600', fontSize: 13 }}>{on ? '✓ ' : ''}{label}</Text>
    </Pressable>
  );
}

export default function NewGroup() {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('💬');
  const [settings, setSettings] = useState(defaultSettings('chat'));
  const [roles, setRoles] = useState<SchoolRole[]>([]);
  const [grades, setGrades] = useState<number[]>([]);
  const [tab, setTab] = useState<Tab>('people');
  const [busy, setBusy] = useState(false);
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  const create = () => {
    const rules: AssignmentRule[] = roles.length || grades.length
      ? [{ id: 'r-1', schoolRoles: roles.length ? roles : undefined, grades: grades.length ? grades : undefined,
           assignAs: settings.mode === 'broadcast' ? 'subscriber' : 'member' }]
      : [];
    const g: Omit<Group, 'id' | 'createdAt' | 'createdBy'> = {
      name: name.trim(), description, icon, color: C.primary, category: 'class', settings, assignmentRules: rules, parentGroupId: null, tags: [],
    };
    setBusy(true);
    createGroup(g).then((ng) => router.replace(`/group/${ng.id}`)).catch((e) => Alert.alert('Couldn’t create the group', errorText(e))).finally(() => setBusy(false));
  };
  const who = roles.length || grades.length
    ? `${roles.length ? ROLES.filter(([r]) => roles.includes(r)).map(([, l]) => l).join(', ') : 'Everyone'}${grades.length ? ` in ${GRADES.filter((g) => grades.includes(g.value)).map((g) => g.short).join(', ')}` : ''}`
    : 'Only people you add';

  return (
    <View style={s.screen}>
      <Stack.Screen options={{ title: 'New group' }} />
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets
        stickyHeaderIndices={[1]}>
        <Card style={{ gap: 8 }}>
          <View style={[s.row, { gap: 10 }]}>
            <TextInput value={icon} onChangeText={(t) => setIcon(t.slice(-2) || '')} maxLength={2} accessibilityLabel="Emoji icon"
              style={{ width: 52, height: 52, borderRadius: 12, borderWidth: 1, borderColor: C.outline, textAlign: 'center', fontSize: 26, backgroundColor: '#fff' }} />
            <TextInput value={name} onChangeText={setName} placeholder="Group name, e.g. 9th Grade Parents" placeholderTextColor={C.muted}
              accessibilityLabel="Group name" maxLength={80}
              style={{ flex: 1, fontSize: 17, fontWeight: '700', color: C.ink, borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 8 }} />
          </View>
          <TextInput value={description} onChangeText={setDescription} placeholder="What the group is for (optional)" placeholderTextColor={C.muted}
            accessibilityLabel="Description" style={{ color: C.ink, paddingVertical: 6 }} />
          <P muted>{MODE_LABELS[settings.mode].title} · {who}</P>
        </Card>

        <View style={{ backgroundColor: C.bg, paddingVertical: 6 }}>
          <SettingsTabs<'people'> value={tab} onChange={setTab} before={[['people', 'People']]} />
        </View>

        {tab === 'people' ? (
          <Card>
            <Text style={{ fontWeight: '700', color: C.ink }}>Add people automatically</Text>
            <P muted>Anyone matching is added and kept in step with the school's roster. Leave both empty to add people yourself.</P>
            <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
              {ROLES.map(([r, l]) => <Chip key={r} label={l} on={roles.includes(r)} onPress={() => setRoles(flip(roles, r))} />)}
            </View>
            <Text style={{ fontWeight: '600', color: C.ink }}>Grades</Text>
            <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
              {GRADES.map((g) => <Chip key={g.value} label={g.short} on={grades.includes(g.value)} onPress={() => setGrades(flip(grades, g.value))} />)}
            </View>
          </Card>
        ) : <SettingsForm value={settings} onChange={setSettings} tab={tab} />}
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card, padding: 12, paddingBottom: 28 }}>
        <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          <Button label={busy ? 'Creating…' : 'Create group'} onPress={create} disabled={!name.trim() || busy} />
        </View>
      </View>
    </View>
  );
}
