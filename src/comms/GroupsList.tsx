/**
 * Groups, on the Connect tab: + New group (staff), the groups someone is in with what's new in each (from Messages), more
 * groups to join, and, folded at the bottom, this year's grade chats for the people who moderate them and the groups
 * someone hid or archived. A parent's grade chat is just one of their groups. Mark all read beside Your groups, and Mark
 * as read in a group's long press menu, clear what's new without opening them (src/comms/markRead.ts).
 */
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorText, hideGroup, joinGroup, type Person } from '../api/connect';
import { NewMessages } from './ChatMute';
import { markRead } from './markRead';
import { MenuSheet } from './MenuSheet';
import { useConversations } from './messages';
import { MODE_LABELS } from './presets';
import { canCreateGroup } from './permissions';
import type { Group } from './types';
import { Button, C, Card, Chip, P, s, HEADING_GROWS } from '../ui';

const markAndTell = (ids: string[]) =>
  markRead(ids.map((id) => ({ kind: 'group' as const, id }))).catch((e) => Alert.alert('Could not mark it read', errorText(e)));

function GroupRow({ g, onPress, onLongPress, action, fresh = 0 }: {
  g: Group; onPress?: () => void; onLongPress?: () => void; action?: React.ReactNode; fresh?: number;
}) {
  return (
    <Card onPress={onPress} onLongPress={onLongPress} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
      <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: g.color + '22', alignItems: 'center', justifyContent: 'center' }}>
        <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 22 }}>{g.icon}</Text>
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

function Heading({ icon, text, right }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string; right?: React.ReactNode }) {
  return (
    <View style={[s.row, { gap: 6, marginTop: 6 }]}>
      <Ionicons name={icon} size={15} color={C.muted} />
      <Text style={{ fontSize: 13, fontWeight: '800', color: C.muted, letterSpacing: 0.6 }}>{text}</Text>
      {right}
    </View>
  );
}

export type GroupLists = { mine: Group[]; discover: Group[]; hidden: Group[]; archived: Group[]; grades: Group[] };

export function GroupsList({ person, lists, onChange }: { person: Person; lists: GroupLists; onChange: () => void }) {
  const [more, setMore] = useState<'grades' | 'hidden' | 'archived' | null>(null);
  const [menu, setMenu] = useState<Group | null>(null);   // the group long pressed
  const conversations = useConversations();
  const { mine, discover, hidden, archived, grades } = lists;
  const fresh = (id: string) => conversations?.find((c) => c.kind === 'group' && c.id === id)?.unread ?? 0;
  return (
    <View style={{ gap: 10 }}>
      {canCreateGroup(person) && <Button label="+ New group" onPress={() => router.push('/group/new')} />}

      <Heading icon="people" text="YOUR GROUPS" right={mine.some((g) => fresh(g.id) > 0) && (
        <Pressable onPress={() => markAndTell(mine.filter((g) => fresh(g.id) > 0).map((g) => g.id))} accessibilityRole="button"
          accessibilityLabel="Mark all your groups read" hitSlop={8}
          style={({ pressed }) => ({ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}>
          <Ionicons name="checkmark-done" size={17} color={C.primary} />
          <Text style={{ color: C.primary, fontWeight: '700', fontSize: 13 }}>Mark all read</Text>
        </Pressable>
      )} />
      {mine.length === 0 && (
        <Card style={{ gap: 6 }}>
          <Text style={{ fontWeight: '800', fontSize: 17, color: C.ink }}>No groups yet</Text>
          <P muted>{discover.length
            ? 'Clubs, teams and other groups at school. Join one below, or the person who runs a group can add you.'
            : 'Clubs, teams and other groups at school show up here once the person who runs one adds you.'}</P>
        </Card>
      )}
      {mine.map((g) => <GroupRow key={g.id} g={g} fresh={fresh(g.id)} onPress={() => router.push(`/group/${g.id}`)}
        onLongPress={fresh(g.id) > 0 ? () => setMenu(g) : undefined} />)}

      {discover.length > 0 && (
        <>
          <Heading icon="search" text="MORE GROUPS" />
          {discover.map((g) => (
            <GroupRow key={g.id} g={g}
              onPress={g.settings.visibility === 'public' || g.settings.visibility === 'school' ? () => router.push(`/group/${g.id}`) : undefined}
              action={g.settings.joinPolicy === 'open'
                ? <Text accessibilityRole="button" style={{ color: C.primary, fontWeight: '700' }} onPress={() => joinGroup(g.id).then(onChange).catch((e) => Alert.alert('Not allowed', e.message))}>Join</Text>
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
                  ? <Text accessibilityRole="button" style={{ color: C.primary, fontWeight: '700' }} onPress={() => hideGroup(g.id, false).then(onChange).catch((e) => Alert.alert('Not allowed', e.message))}>Show</Text>
                  : key === 'archived' ? <Text style={{ color: C.muted, fontSize: 12 }}>Restore or delete in its settings</Text> : undefined} />
            ))}
          </View>
        ))}
      {menu && (
        <MenuSheet title={menu.name} note={`${fresh(menu.id)} new`} onClose={() => setMenu(null)} items={[
          { icon: 'checkmark-done-outline', label: 'Mark as read', run: () => markAndTell([menu.id]) },
          { icon: 'chatbubbles-outline', label: 'Open', run: () => router.push(`/group/${menu.id}`) },
        ]} />
      )}
    </View>
  );
}
