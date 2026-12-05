/**
 * Groups, on the Connect tab: + New group (staff), the groups someone is in with what's new in each (from Messages), more
 * groups to join, and, folded at the bottom, this year's grade chats for the people who moderate them and the groups
 * someone hid or archived. A parent's grade chat is just one of their groups.
 */
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { hideGroup, joinGroup, type Person } from '../api/connect';
import { NewMessages } from './ChatMute';
import { useConversations } from './messages';
import { MODE_LABELS } from './presets';
import { canCreateGroup } from './permissions';
import type { Group } from './types';
import { Button, C, Card, Chip, P, s } from '../ui';

function GroupRow({ g, onPress, action, fresh = 0 }: { g: Group; onPress?: () => void; action?: React.ReactNode; fresh?: number }) {
  return (
    <Card onPress={onPress} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: g.color + '22', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 22 }}>{g.icon}</Text>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontWeight: '700', color: C.ink }}>{g.name}{g.settings.locked ? '  🔒' : ''}</Text>
        {!!g.description && <P muted>{g.description}</P>}
        <View style={s.row}>
          <Chip label={MODE_LABELS[g.settings.mode].title} color={g.color} />
          <Chip label={g.grade != null ? 'grade parents' : g.settings.visibility} color={C.muted} />
        </View>
        <NewMessages n={fresh} />
      </View>
      {action ?? (onPress && <Ionicons name="chevron-forward" size={20} color={C.muted} />)}
    </Card>
  );
}

function Heading({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={[s.row, { gap: 6, marginTop: 6 }]}>
      <Ionicons name={icon} size={15} color={C.muted} />
      <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, letterSpacing: 0.6 }}>{text}</Text>
    </View>
  );
}

export type GroupLists = { mine: Group[]; discover: Group[]; hidden: Group[]; archived: Group[]; grades: Group[] };

export function GroupsList({ person, lists, onChange }: { person: Person; lists: GroupLists; onChange: () => void }) {
  const [more, setMore] = useState<'grades' | 'hidden' | 'archived' | null>(null);
  const conversations = useConversations();
  const { mine, discover, hidden, archived, grades } = lists;
  const fresh = (id: string) => conversations?.find((c) => c.kind === 'group' && c.id === id)?.unread ?? 0;
  return (
    <View style={{ gap: 10 }}>
      {canCreateGroup(person) && <Button label="+ New group" onPress={() => router.push('/group/new')} />}

      <Heading icon="people" text="YOUR GROUPS" />
      {mine.length === 0 && (
        <Card style={{ gap: 6 }}>
          <Text style={{ fontWeight: '800', fontSize: 17, color: C.ink }}>No groups yet</Text>
          <P muted>{discover.length
            ? 'Clubs, teams and other groups at school. Join one below, or the person who runs a group can add you.'
            : 'Clubs, teams and other groups at school show up here once the person who runs one adds you.'}</P>
        </Card>
      )}
      {mine.map((g) => <GroupRow key={g.id} g={g} fresh={fresh(g.id)} onPress={() => router.push(`/group/${g.id}`)} />)}

      {discover.length > 0 && (
        <>
          <Heading icon="search" text="MORE GROUPS" />
          {discover.map((g) => (
            <GroupRow key={g.id} g={g}
              onPress={g.settings.visibility === 'public' || g.settings.visibility === 'school' ? () => router.push(`/group/${g.id}`) : undefined}
              action={g.settings.joinPolicy === 'open'
                ? <Text style={{ color: C.primary, fontWeight: '700' }} onPress={() => joinGroup(g.id).then(onChange).catch((e) => Alert.alert('Not allowed', e.message))}>Join</Text>
                : <Text style={{ color: C.muted, fontSize: 12 }}>{g.settings.joinPolicy === 'request' ? 'Ask a moderator' : 'By invitation'}</Text>} />
          ))}
        </>
      )}

      {([
        ['grades', 'GRADE CHATS (YOU MODERATE THEM)', grades],
        ['hidden', 'HIDDEN FROM MY LIST', hidden],
        ['archived', 'ARCHIVED (ONLY OWNERS SEE THEM)', archived],
      ] as const).map(([key, label, list]) =>
        list.length > 0 && (
          <View key={key} style={{ gap: 8 }}>
            <Text onPress={() => setMore(more === key ? null : key)} accessibilityRole="button" accessibilityState={{ expanded: more === key }}
              style={{ fontSize: 12, fontWeight: '700', color: C.muted, marginTop: 8 }}>
              {label} ({list.length}) {more === key ? '▾' : '▸'}
            </Text>
            {more === key && list.map((g) => (
              <GroupRow key={g.id} g={g} onPress={() => router.push(`/group/${g.id}`)}
                action={key === 'hidden'
                  ? <Text style={{ color: C.primary, fontWeight: '700' }} onPress={() => hideGroup(g.id, false).then(onChange).catch((e) => Alert.alert('Not allowed', e.message))}>Show</Text>
                  : key === 'archived' ? <Text style={{ color: C.muted, fontSize: 12 }}>Restore or delete in its settings</Text> : undefined} />
            ))}
          </View>
        ))}
    </View>
  );
}
