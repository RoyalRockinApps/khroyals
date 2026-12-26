/**
 * Messages (the chat icon beside the bell): every conversation the person is in, newest first, with how many messages
 * are new in each: their groups, the class, team and Volunteer chats, Ask the Teacher (with a student, or with a
 * child's parents) and Ask the School. A tap opens the conversation itself; opening it marks it read. So does Mark all
 * read, and Mark as read in a conversation's long press menu, without opening it (src/comms/markRead.ts). The last 90
 * days. The + in the header starts a new one, with the ways this person can (`newMessageChoices`).
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorText, live, me, myChildren, mySections, type Conversation } from '../../src/api/connect';
import { KIND_ICON, KIND_LABEL, conversationHref, newMessageChoices, whenLabel } from '../../src/comms/conversations';
import { markRead } from '../../src/comms/markRead';
import { MenuSheet } from '../../src/comms/MenuSheet';
import { loadMessages, useConversations } from '../../src/comms/messages';
import { C, Card, H, Loading, P, s, HEADING_GROWS } from '../../src/ui';

/** Mark conversations read, saying so if it didn't work. */
const markAndTell = (items: Conversation[]) =>
  markRead(items).catch((e) => Alert.alert('Could not mark it read', errorText(e)));

function Row({ c, onMenu }: { c: Conversation; onMenu: (c: Conversation) => void }) {
  const fresh = c.unread > 0;
  const about = [KIND_LABEL[c.kind], c.about].filter(Boolean).join(' · ');
  const preview = c.lastAuthor ? `${c.lastAuthor}: ${c.lastBody}` : c.lastBody;
  return (
    <Pressable onPress={() => router.push(conversationHref(c))} accessibilityRole="button"
      onLongPress={fresh ? () => onMenu(c) : undefined}
      accessibilityLabel={`${c.title}, ${about}${fresh ? `, ${c.unread} new` : ''}${c.muted ? ', muted' : ''}. ${preview}`}
      accessibilityHint={fresh ? 'Long press to mark it read' : undefined}
      accessibilityActions={fresh ? [{ name: 'activate' }, { name: 'markRead', label: 'Mark as read' }] : undefined}
      onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'markRead' ? markAndTell([c]) : router.push(conversationHref(c)))}
      style={({ pressed }) => [{
        flexDirection: 'row', gap: 12, paddingVertical: 12, paddingHorizontal: 12, backgroundColor: C.card,
        borderRadius: 14, borderWidth: 1, borderColor: fresh ? C.primary : C.outline, marginBottom: 8,
      }, pressed && { opacity: 0.7 }]}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.bg, borderWidth: 1, borderColor: C.outline,
        alignItems: 'center', justifyContent: 'center' }}>
        <Text maxFontSizeMultiplier={HEADING_GROWS} style={{ fontSize: 22 }} accessible={false}>{c.icon || KIND_ICON[c.kind]}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: fresh ? '800' : '700', color: C.ink }}>{c.title}</Text>
          {c.muted && <Ionicons name="notifications-off" size={14} color={C.muted} accessible={false} />}
          <Text style={{ fontSize: 12, color: fresh ? C.primary : C.muted, fontWeight: fresh ? '700' : '400' }}>{whenLabel(c.lastAt)}</Text>
        </View>
        <Text numberOfLines={1} style={{ fontSize: 12, color: C.muted, marginTop: 1 }}>{about}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 4 }}>
          <Text numberOfLines={2} style={{ flex: 1, fontSize: 14, color: fresh ? C.ink : C.muted }}>{preview}</Text>
          {fresh && (
            <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center',
              backgroundColor: c.muted ? C.muted : C.danger }}>
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }} accessible={false}>{c.unread > 99 ? '99+' : c.unread}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

export default function MessagesScreen() {
  const list = useConversations();
  const [onlyNew, setOnlyNew] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [has, setHas] = useState<{ children: number; sections: number } | null>(null);
  const [writing, setWriting] = useState(false);
  const [menu, setMenu] = useState<Conversation | null>(null);   // the conversation long pressed
  useFocusEffect(useCallback(() => {
    loadMessages();
    if (!live) return;
    // One that couldn't be read stays as it was, and is asked again the next time the screen is opened.
    Promise.all([myChildren().catch(() => null), mySections().catch(() => null)])
      .then(([children, sections]) => setHas((h) => ({ children: children?.length ?? h?.children ?? 0, sections: sections?.length ?? h?.sections ?? 0 })));
  }, []));
  const refresh = () => { setRefreshing(true); loadMessages().finally(() => setRefreshing(false)); };
  const choices = has ? newMessageChoices(me(), has) : [];

  const header = (
    <Stack.Screen options={{
      title: 'Messages',
      headerRight: choices.length ? () => (
        <Pressable onPress={() => setWriting(true)} accessibilityRole="button" accessibilityLabel="New message" hitSlop={8}
          style={({ pressed }) => ({ paddingHorizontal: 8, opacity: pressed ? 0.6 : 1 })}>
          <Ionicons name="create-outline" size={24} color="#fff" />
        </Pressable>
      ) : undefined,
    }} />
  );
  const sheet = writing && (
    <MenuSheet title="New message" note="Who do you want to write to?" onClose={() => setWriting(false)}
      items={choices.map((c) => ({ icon: c.icon as keyof typeof Ionicons.glyphMap, label: c.label, run: () => router.push(c.href as never) }))} />
  );
  const menuSheet = menu && (
    <MenuSheet title={menu.title} note={`${menu.unread} new`} onClose={() => setMenu(null)} items={[
      { icon: 'checkmark-done-outline', label: 'Mark as read', run: () => markAndTell([menu]) },
      { icon: 'chatbubbles-outline', label: 'Open', run: () => router.push(conversationHref(menu)) },
    ]} />
  );
  if (!list) return <>{header}<Loading />{sheet}</>;
  const shown = onlyNew ? list.filter((c) => c.unread > 0) : list;
  const fresh = list.filter((c) => c.unread > 0).length;

  const tab = (label: string, on: boolean, press: () => void) => (
    <Pressable onPress={press} accessibilityRole="tab" accessibilityState={{ selected: on }}
      style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1,
        borderColor: on ? C.primary : C.outline, backgroundColor: on ? C.primary : C.card }}>
      <Text style={{ color: on ? '#fff' : C.ink, fontWeight: '700', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );

  return (<>
    <FlatList
      style={s.screen} contentContainerStyle={s.pad} data={shown} keyExtractor={(c) => `${c.kind}:${c.id}`}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.primary} />}
      ListHeaderComponent={<>{header}
        {list.length > 0 && (
          <View accessibilityRole="tablist" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            {tab('All', !onlyNew, () => setOnlyNew(false))}
            {tab(fresh ? `New (${fresh})` : 'New', onlyNew, () => setOnlyNew(true))}
            {fresh > 0 && (
              <Pressable onPress={() => markAndTell(list.filter((c) => c.unread > 0))} accessibilityRole="button"
                accessibilityLabel={`Mark all ${fresh} as read`} hitSlop={6}
                style={({ pressed }) => ({ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}>
                <Ionicons name="checkmark-done" size={18} color={C.primary} />
                <Text style={{ color: C.primary, fontWeight: '700', fontSize: 14 }}>Mark all read</Text>
              </Pressable>
            )}
          </View>
        )}</>}
      ListEmptyComponent={onlyNew
        ? <Card><H>You're all caught up</H><P muted>Nothing new in your conversations.</P></Card>
        : <Card><H>No messages yet</H><P muted>Your groups, class and team chats, Volunteer chats, Ask the Teacher and Ask the School show up here once someone writes.</P></Card>}
      ListFooterComponent={list.length > 0 ? <P muted>Conversations from the last 90 days.</P> : null}
      renderItem={({ item }) => <Row c={item} onMenu={setMenu} />}
    />
    {sheet}
    {menuSheet}
  </>);
}
