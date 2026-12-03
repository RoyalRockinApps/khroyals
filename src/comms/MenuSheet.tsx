/**
 * A menu that slides up from the bottom (a chat message's long press, the message box's +, muting a group): an optional
 * line or two on top, then a row per choice. Tapping a choice closes it first; tapping outside closes it.
 */
import type { ReactNode } from 'react';
import { Modal, Pressable, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, P, s } from '../ui';

export type MenuItem = { icon: keyof typeof Ionicons.glyphMap; label: string; danger?: boolean; run: () => void };

export function MenuSheet({ title, note, top, items, empty, onClose }: {
  title?: string; note?: string; top?: ReactNode; items: MenuItem[]; empty?: string; onClose: () => void;
}) {
  const pick = (run: () => void) => { onClose(); run(); };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' }} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={[s.sheet, { backgroundColor: C.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, paddingBottom: 36, gap: 4 }]}>
          {!!title && <Text style={{ fontSize: 17, fontWeight: '800', color: C.ink }} accessibilityRole="header">{title}</Text>}
          {!!note && <Text style={{ color: C.muted, marginBottom: 6 }}>{note}</Text>}
          {top}
          {items.map((item) => (
            <Pressable key={item.label} onPress={() => pick(item.run)} accessibilityRole="button" accessibilityLabel={item.label}
              style={({ pressed }) => [s.row, { gap: 12, paddingVertical: 11, paddingHorizontal: 8, borderRadius: 12 }, pressed && { backgroundColor: C.bg }]}>
              <Ionicons name={item.icon} size={21} color={item.danger ? C.danger : C.primary} />
              <Text style={{ fontSize: 16, fontWeight: '700', color: item.danger ? C.danger : C.ink }}>{item.label}</Text>
            </Pressable>
          ))}
          {!items.length && !!empty && <P muted>{empty}</P>}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
