/**
 * Connect (the tab where Share was): the school's groups. The groups someone is in, with what's new in each, + New group
 * for staff, more groups to join, and the ones they hid or archived (src/comms/GroupsList.tsx). Their messages also show
 * in Messages. Family and Substitute accounts have no groups, so they get a short note instead.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {
  isFamily, isSubstitute, listArchivedGroups, listDiscoverableGroups, listHiddenGroups, listMyGroups, live, onAuthChange, session, type Person,
} from '../../src/api/connect';
import { GroupsList, type GroupLists } from '../../src/comms/GroupsList';
import { SignIn } from '../../src/comms/SignIn';
import { Button, C, Card, Loading, P, s } from '../../src/ui';
import { SCHOOL } from '../../src/school';

export default function Connect() {
  const [ready, setReady] = useState(false);
  const [person, setPerson] = useState<Person | null>(null);
  const [groups, setGroups] = useState<GroupLists | null>(null);

  const load = useCallback(async () => {
    try {
      const p = await session();
      setPerson(p);
      if (!p || p.pending || isFamily(p) || isSubstitute(p)) setGroups(null);
      else {
        const [mine, discover, hidden, archived] = await Promise.all([
          listMyGroups(), listDiscoverableGroups(), listHiddenGroups().catch(() => []), listArchivedGroups().catch(() => []),
        ]);
        setGroups({ mine, discover, hidden, archived });
      }
    } catch (e: any) {
      Alert.alert('Could not load the groups', e.message);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => onAuthChange(load), [load]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!ready) return <Loading />;
  if (live && !person) return <SignIn onDone={load} />;
  if (!person) return <Loading />;

  const note: { title: string; text: string; button?: { label: string; href: '/activities' | '/sub' } } | null = person.pending
    ? { title: 'Waiting for approval', text: `Once a ${SCHOOL.name} administrator confirms your account, your groups show up here.` }
    : isFamily(person)
      ? { title: 'Family account', text: 'Groups are for parents, students and staff. You can still follow activities and sign up to volunteer.',
        button: { label: 'Open Activities', href: '/activities' } }
      : isSubstitute(person)
        ? { title: 'Substitute account', text: 'Groups are for parents, students and staff. Your classes are in Sub Days.',
          button: { label: 'Open Sub Days', href: '/sub' } }
        : null;

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      {note ? (
        <Card style={{ gap: 6 }}>
          <Text style={{ fontWeight: '800', fontSize: 17, color: C.ink }}>{note.title}</Text>
          <P muted>{note.text}</P>
          {note.button && <Button label={note.button.label} onPress={() => router.push(note.button!.href)} />}
        </Card>
      ) : groups ? (
        <View style={{ gap: 10 }}>
          <GroupsList person={person} lists={groups} onChange={load} />
        </View>
      ) : <Loading />}
    </ScrollView>
  );
}
