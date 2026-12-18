/**
 * My profile → Blocked people (src/api/moderation.ts): who this person blocked from a chat message's long press. Their
 * messages are hidden in every chat and nothing they send reaches this person; Unblock undoes it. Nobody else sees it.
 */
import { Alert, ScrollView, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { blockPerson, errorText, getUser, useBlocked } from '../../src/api/connect';
import { Avatar, Button, C, Card, P, s } from '../../src/ui';

export default function Blocked() {
  const blocked = [...useBlocked()];
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <Stack.Screen options={{ title: 'Blocked people' }} />
      <P muted>You don't see their messages in any chat, and you aren't notified about them. They aren't told. School announcements and emergency alerts still reach you.</P>
      {blocked.length === 0 && <Card><P muted>You haven't blocked anyone. To block someone, press and hold one of their messages.</P></Card>}
      {blocked.map((id) => {
        const u = getUser(id);
        const name = u ? `${u.firstName} ${u.lastName}`.trim() : 'Someone';
        return (
          <Card key={id} style={{ ...s.row, gap: 12, alignItems: 'center' }}>
            <Avatar person={u} size={36} />
            <Text style={{ flex: 1, fontWeight: '700', color: C.ink }}>{name}</Text>
            <View><Button kind="ghost" label="Unblock" onPress={() => blockPerson(id, false).catch((e) => Alert.alert('Not unblocked', errorText(e)))} /></View>
          </Card>
        );
      })}
    </ScrollView>
  );
}
