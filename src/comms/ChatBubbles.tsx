/**
 * Chat bubbles: the one look for every chat in the app (Connect's Group Chat, a Volunteer opportunity's chat, a class's
 * and a team's parent chats, Ask the Teacher and Ask the School). Yours are on the right in light blue, everyone else's
 * on the left, the newest at the bottom. A person's messages sent close together are one run (chatRuns.ts): their name
 * and the time show once on top, their picture and the bubble's tail beside the last one. A leader's messages (the
 * volunteer leader, the coaches, the teacher, the school's answers) are filled in the school color with a star. A new
 * chat uses these rather than drawing its own.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, Pressable, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GOLD } from '../sports/ui';
import { Avatar, C, Card, Input, P, s } from '../ui';
import { chatRows, timeLabel, type ChatItem, type ChatRow } from './chatRuns';
import { ChatFiles } from '../chat/ChatFiles';
import { previewText, type ChatFile } from '../chat/files';
import { notBlocked, useBlocked, type ReportKind } from '../api/connect';
import { MessageOptions, type Reportable } from './ReportSheet';

/** A message: its words and any photos, videos and PDFs sent with it (drawn in its bubble, src/chat/ChatFiles.tsx). */
export type ChatMessage = ChatItem & { body: string; files?: ChatFile[] };

/** Your bubbles' fill and edge. */
export const MINE = '#E6ECFA';
const MINE_EDGE = '#CBD6F2';

export type ChatLook<M extends ChatMessage> = {
  meId: string | null;
  /** The sender's name (only shown for other people's messages). */
  name: (m: M) => string;
  /** Who sent it, for their picture beside their messages; leave it out for no pictures. */
  person?: (m: M) => { firstName?: string; lastName?: string; avatar?: string } | null | undefined;
  /** What a leader is called here ("Coach", "Volunteer Leader"), or null for everyone else. */
  leader?: (m: M) => string | null;
  /** What a long press does on this message (and the screen reader's action for it), if anything. */
  action?: (m: M) => { label: string; run: () => void } | null;
  /** A bold line above the text (a post's title). */
  heading?: (m: M) => string | null | undefined;
  /** More inside the bubble, under the text (a poll, a picture). */
  inside?: (m: M, mine: boolean) => ReactNode;
  /** Under the bubble (reactions, waiting for approval, replies). */
  below?: (m: M, mine: boolean) => ReactNode;
  /**
   * Which chat this is, for Report and Block on other people's messages (Apple's guideline 1.2; src/comms/ReportSheet.tsx):
   * every chat gives it. `ChatBubbles` adds them to the long press and hides messages from people this person blocked.
   */
  reportAs?: ReportKind | ((m: M) => ReportKind | null);
};

/** The message as a report needs it, or null when there's nothing to report (your own, or a chat without reportAs). */
export function reportableOf<M extends ChatMessage>(m: M, look: ChatLook<M>): Reportable | null {
  const kind = typeof look.reportAs === 'function' ? look.reportAs(m) : look.reportAs;
  if (!kind || (!!look.meId && m.authorId === look.meId)) return null;
  return { kind, id: m.id, authorId: m.authorId ?? null, authorName: look.name(m) };
}

/** One row of a chat: a day line, or a message bubble. For a FlatList; `ChatBubbles` draws them all in a View. */
export function ChatRowView<M extends ChatMessage>({ row, look }: { row: ChatRow<M>; look: ChatLook<M> }) {
  if (row.kind === 'day') {
    return (
      <View style={{ alignItems: 'center', marginTop: 14, marginBottom: 2 }}>
        <Text accessibilityRole="header" style={{ fontSize: 12, fontWeight: '800', color: C.muted, backgroundColor: C.line + '99',
          paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' }}>{row.label}</Text>
      </View>
    );
  }
  const { m, first, last } = row;
  const mine = !!look.meId && m.authorId === look.meId;
  const tag = look.leader?.(m) ?? null;
  const lead = !!tag;
  const action = look.action?.(m) ?? null;
  const pictures = !!look.person && !mine;
  const name = mine ? 'You' : look.name(m);
  const time = timeLabel(m.createdAt);
  const heading = look.heading?.(m) || null;
  const inside = look.inside?.(m, mine) ?? null;
  const files = m.files?.length ? m.files : null;
  const ink = lead ? '#fff' : C.ink;
  return (
    <View style={{ marginTop: first ? 10 : 3, flexDirection: 'row', alignItems: 'flex-end', justifyContent: mine ? 'flex-end' : 'flex-start', gap: 6 }}>
      {pictures && <View style={{ width: 30 }}>{last && <Avatar person={look.person!(m)} size={30} />}</View>}
      <View style={{ maxWidth: '80%', alignItems: mine ? 'flex-end' : 'flex-start', gap: 3 }}>
        {first && (
          <View style={[s.row, { gap: 6, paddingHorizontal: 6 }]}>
            {lead && <Ionicons name="star" size={12} color={GOLD} />}
            {(!mine || lead) && (
              <Text style={{ fontWeight: '800', fontSize: 13, color: C.ink, flexShrink: 1 }} numberOfLines={1}>{name}{tag ? ` · ${tag}` : ''}</Text>
            )}
            <Text style={{ fontSize: 12, color: C.muted }}>{time}</Text>
          </View>
        )}
        <Pressable onLongPress={action?.run} delayLongPress={400}
          accessible={!inside && !files} accessibilityLabel={`${name}, ${time}: ${heading ? `${heading}. ` : ''}${previewText(m.body, m.files)}`}
          accessibilityHint={action ? `Long press: ${action.label}` : undefined}
          accessibilityActions={action ? [{ name: 'longpress', label: action.label }] : undefined}
          onAccessibilityAction={action ? () => action.run() : undefined}
          style={({ pressed }) => [{
            paddingHorizontal: 13, paddingVertical: 8, gap: 6, borderRadius: 18, borderWidth: lead ? 0 : 1,
            backgroundColor: lead ? C.primary : mine ? MINE : C.card, borderColor: mine ? MINE_EDGE : C.line,
          }, last && (mine ? { borderBottomRightRadius: 4 } : { borderBottomLeftRadius: 4 }), pressed && !!action && { opacity: 0.8 }]}>
          {!!heading && <Text style={{ fontSize: 16, fontWeight: '800', color: ink }}>{heading}</Text>}
          {files && <ChatFiles files={files} />}
          {!!m.body && <Text style={{ fontSize: 16, lineHeight: 22, color: ink, fontWeight: lead ? '600' : '400' }}>{m.body}</Text>}
          {inside}
        </Pressable>
        {look.below?.(m, mine)}
      </View>
    </View>
  );
}

/** A whole chat in a View (inside a ScrollView): the rows top to bottom, or a card saying it's empty. */
export function ChatBubbles<M extends ChatMessage>({ messages, empty, ...look }: ChatLook<M> & { messages: M[]; empty?: string }) {
  const blocked = useBlocked();
  const [menu, setMenu] = useState<{ m: Reportable; base: { label: string; run: () => void } | null } | null>(null);
  const shown = notBlocked(messages, blocked);
  if (!shown.length) return empty ? <Card><P muted>{empty}</P></Card> : null;
  // Other people's messages get Report and Block next to the chat's own long press (Remove, say).
  const withReport: ChatLook<M> = !look.reportAs ? look : {
    ...look,
    action: (m) => {
      const base = look.action?.(m) ?? null;
      const r = reportableOf(m, look);
      return r ? { label: 'Message options', run: () => setMenu({ m: r, base }) } : base;
    },
  };
  return (
    <View>
      {chatRows(shown).map((row) => <ChatRowView key={row.key} row={row} look={withReport} />)}
      {menu && <MessageOptions m={menu.m} meId={look.meId} base={menu.base} onClose={() => setMenu(null)} />}
    </View>
  );
}

/** The round + on the left of a message box: more to send than text (photos, a poll). It puts the keyboard away first. */
export function PlusButton({ onPress, label = 'More' }: { onPress: () => void; label?: string }) {
  return (
    <Pressable onPress={() => { Keyboard.dismiss(); onPress(); }} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.outline, backgroundColor: C.bg,
        alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
      <Ionicons name="add" size={26} color={C.primary} />
    </Pressable>
  );
}

/** The text box and the round Send button under a chat, with a + on the left when there's more to send (`onMore`). */
export function ChatComposer({ value, onChange, onSend, busy, placeholder, maxLength = 1000, onMore, moreLabel, attached, ready }: {
  value: string; onChange: (text: string) => void; onSend: () => void; busy?: boolean; placeholder: string; maxLength?: number;
  onMore?: () => void; moreLabel?: string;
  /** Above the box: the photos and files picked to send (src/chat/useChatAttach.tsx). */
  attached?: ReactNode;
  /** Send works without words (files are picked). */
  ready?: boolean;
}) {
  const off = !!busy || (!value.trim() && !ready);
  return (
    <View style={{ gap: 8 }}>
    {attached}
    <View style={[s.row, { gap: 8, alignItems: 'flex-end' }]}>
      {onMore && <PlusButton onPress={onMore} label={moreLabel} />}
      <Input placeholder={placeholder} value={value} onChangeText={onChange} multiline maxLength={maxLength}
        style={{ flex: 1, maxHeight: 120, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11 }} />
      <Pressable onPress={onSend} disabled={off} accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: off }}
        style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center',
          opacity: off ? 0.4 : pressed ? 0.8 : 1 })}>
        <Ionicons name="send" size={19} color="#fff" />
      </Pressable>
    </View>
    </View>
  );
}

/** The gold stripe between a chat's messages and its typing area: every chat has it. */
export const CHAT_STRIPE = { borderTopWidth: 3, borderTopColor: GOLD } as const;

type Scrolls = { scrollToEnd: (o?: { animated?: boolean }) => void };

/**
 * Keeps a chat's list at the newest message: at the bottom when it opens, when a message comes in or the keyboard opens
 * while you're at the bottom, but not while you're scrolled up reading. `toBottom()` after you send.
 */
export function useStickToBottom<T extends Scrolls>() {
  const ref = useRef<T>(null);
  const near = useRef(true);
  // Made once, so they're the same functions on every render.
  const [handlers] = useState(() => {
    // A moment later: a new size reaches the code before the phone has drawn it, and a scroll sent before then is cut
    // short to the old size (the keyboard opening, a new message).
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A FlatList works out its end from sizes it noted along the way, which can be from halfway through the keyboard
    // sliding in; the scroll view under it goes by its size right now.
    const scroller = (): Scrolls | null => {
      const list = ref.current as (T & { getNativeScrollRef?: () => unknown }) | null;
      const native = list?.getNativeScrollRef?.() as Partial<Scrolls> | null | undefined;
      return native?.scrollToEnd ? (native as Scrolls) : list;
    };
    const later = (animated: boolean) => {
      clearTimeout(timer);
      timer = setTimeout(() => scroller()?.scrollToEnd({ animated }), 80);
    };
    const end = () => { if (near.current) later(false); };
    // Whether you're at the bottom only changes when you scroll: a list shrinking for the keyboard scrolls too, and
    // mustn't count as reading back. (The web has no drag events, so any scroll counts there.)
    const where = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      near.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 120;
    };
    return {
      ...(Platform.OS === 'web'
        ? { onScroll: where, scrollEventThrottle: 100 }
        : { onScrollEndDrag: where, onMomentumScrollEnd: where }),
      onContentSizeChange: end,
      onLayout: end,
      toBottom: () => { near.current = true; later(true); },
      /** Once the keyboard is all the way up (the list shrinks while it slides in). */
      keyboardUp: () => { if (near.current) later(true); },
    };
  });
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', handlers.keyboardUp);
    return () => sub.remove();
  }, [handlers]);
  const { keyboardUp: _, ...props } = handlers;
  return { ref, ...props };
}
