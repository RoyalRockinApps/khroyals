/**
 * A Connect group's settings, for a new group (app/group/new.tsx) and an existing one (app/group/[id]/settings.tsx).
 * One part at a time behind tabs (Style, Access, Who can…, Moderation) so nothing needs a long scroll: the style is
 * four cards, and each "Who can…" permission is one line whose level opens a short list to pick from.
 */
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Audience, GroupMode, GroupPermissions, GroupSettings, JoinPolicy, Visibility } from './types';
import { MODE_LABELS, PERMISSION_PRESETS } from './presets';
import { MenuSheet } from './MenuSheet';
import { C, Card, Field, P, s } from '../ui';

const AUDIENCES: Audience[] = ['nobody', 'owners', 'moderators', 'members', 'subscribers'];
const AUDIENCE_LABELS: Record<Audience, string> = {
  nobody: 'Nobody', owners: 'Owners', moderators: 'Moderators', members: 'Members', subscribers: 'Subscribers',
};
const PERM_LABELS: Record<keyof GroupPermissions, string> = {
  viewContent: 'Read posts', post: 'Create posts', comment: 'Reply / comment', react: 'React & vote',
  askQuestion: 'Ask questions', answerQuestion: 'Answer questions', attachFiles: 'Attach files',
  createPolls: 'Create polls', pin: 'Pin posts', seeMemberList: 'See member list',
  directMessageMembers: 'DM other members', mentionEveryone: '@everyone',
};
const MODE_ICONS: Record<GroupMode, string> = { chat: '💬', forum: '🗂️', broadcast: '📣', qa: '❓' };
const VISIBILITY_LABELS: Record<Visibility, string> = { public: 'Public', school: 'School', private: 'Private', hidden: 'Hidden' };
const JOIN_LABELS: Record<JoinPolicy, string> = { assigned: 'Assigned', open: 'Open', request: 'Request', invite: 'Invite' };

export type SettingsTab = 'style' | 'access' | 'who' | 'moderation';
const TABS: [SettingsTab, string][] = [['style', 'Style'], ['access', 'Access'], ['who', 'Who can…'], ['moderation', 'Moderation']];

export function Seg<T extends string>({ value, options, onChange, labels }: { value: T; options: T[]; onChange: (v: T) => void; labels?: Record<string, string> }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {options.map((o) => (
        <Pressable key={o} onPress={() => onChange(o)} accessibilityRole="button" accessibilityState={{ selected: o === value }}
          style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: o === value ? C.primary : C.outline, backgroundColor: o === value ? C.primary : '#fff' }}>
          <Text style={{ color: o === value ? '#fff' : C.ink, fontSize: 13 }}>{labels?.[o] ?? o}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** The tabs along the top: one part of the settings at a time (`before`: a screen's own tabs ahead of them). */
export function SettingsTabs<T extends string = SettingsTab>({ value, onChange, before = [] }: {
  value: T | SettingsTab; onChange: (t: T | SettingsTab) => void; before?: [T, string][];
}) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: '#E5E7EB', borderRadius: 10, padding: 3 }} accessibilityRole="tablist">
      {[...before, ...TABS].map(([k, l]) => (
        <Pressable key={k} onPress={() => onChange(k)} accessibilityRole="tab" accessibilityState={{ selected: value === k }}
          style={{ flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: 'center', backgroundColor: value === k ? '#fff' : 'transparent' }}>
          <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: value === k ? '800' : '600', color: value === k ? C.primary : C.muted }}>{l}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const Toggle = ({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) => (
  <View style={[s.row, { justifyContent: 'space-between' }]}>
    <View style={{ flex: 1 }}><Text style={{ fontWeight: '600', color: C.ink }}>{label}</Text>{hint && <P muted>{hint}</P>}</View>
    <Switch value={value} onValueChange={onChange} trackColor={{ true: C.primary, false: C.outline }} accessibilityLabel={label} />
  </View>
);

const Label = ({ children }: { children: string }) => <Text style={{ fontWeight: '600', color: C.ink }}>{children}</Text>;

/** The four styles as cards, two across: picking one sets its permissions. */
function StylePicker({ value, onChange }: { value: GroupMode; onChange: (m: GroupMode) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
      {(Object.keys(MODE_LABELS) as GroupMode[]).map((m) => {
        const on = m === value;
        return (
          <View key={m} style={{ width: '50%', padding: 4 }}>
            <Pressable onPress={() => onChange(m)} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={MODE_LABELS[m].title}
              style={{ borderRadius: 12, borderWidth: 2, borderColor: on ? C.primary : C.outline, backgroundColor: on ? `${C.primary}10` : '#fff', padding: 10, gap: 2, minHeight: 92 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: on ? C.primary : C.ink }}>{MODE_ICONS[m]} {MODE_LABELS[m].title}</Text>
              <Text numberOfLines={3} style={{ fontSize: 12, lineHeight: 16, color: C.muted }}>{MODE_LABELS[m].blurb}</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

/**
 * The settings, one tab at a time. Pass `tab` / `onTab` to put the tabs elsewhere (pinned on top of a screen);
 * otherwise they sit above the form. `lockable` adds Lock group (an existing group's settings).
 */
export function SettingsForm({ value, onChange, tab: shown, onTab, lockable = false }: {
  value: GroupSettings; onChange: (v: GroupSettings) => void; tab?: SettingsTab; onTab?: (t: SettingsTab) => void; lockable?: boolean;
}) {
  const [own, setOwn] = useState<SettingsTab>('style');
  const tab = shown ?? own;
  const [picking, setPicking] = useState<keyof GroupPermissions | null>(null);
  const set = (patch: Partial<GroupSettings>) => onChange({ ...value, ...patch });
  const setPerm = (k: keyof GroupPermissions, a: Audience) => set({ permissions: { ...value.permissions, [k]: a } });

  return (
    <View style={{ gap: 12 }}>
      {!shown && <SettingsTabs value={tab} onChange={(t) => (onTab ?? setOwn)(t as SettingsTab)} />}

      {tab === 'style' && (
        <Card>
          <StylePicker value={value.mode} onChange={(mode) => set({ mode, permissions: { ...PERMISSION_PRESETS[mode] } })} />
          <P muted>Picking a style sets who can do what (Who can…); change any of it after.</P>
          {lockable && (
            <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 }}>
              <Toggle label="🔒 Lock group" hint="Instantly makes everything read-only for non-moderators." value={value.locked} onChange={(locked) => set({ locked })} />
              {value.locked && <Field label="Reason shown to members" placeholder="e.g. Paused for the holidays" value={value.lockReason ?? ''} onChangeText={(lockReason) => set({ lockReason })} />}
            </View>
          )}
        </Card>
      )}

      {tab === 'access' && (
        <Card>
          <Label>Who can find it</Label>
          <Seg<Visibility> value={value.visibility} options={['public', 'school', 'private', 'hidden']} labels={VISIBILITY_LABELS} onChange={(visibility) => set({ visibility })} />
          <Label>How people join</Label>
          <Seg<JoinPolicy> value={value.joinPolicy} options={['assigned', 'open', 'request', 'invite']} labels={JOIN_LABELS} onChange={(joinPolicy) => set({ joinPolicy })} />
          <Toggle label="Members can leave" value={value.membersCanLeave} onChange={(membersCanLeave) => set({ membersCanLeave })} />
        </Card>
      )}

      {tab === 'who' && (
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          <P muted>Each level includes the ones before it: owners, moderators, members, subscribers.</P>
          {(Object.keys(PERM_LABELS) as (keyof GroupPermissions)[]).map((k, i) => (
            <Pressable key={k} onPress={() => setPicking(k)} accessibilityRole="button" accessibilityLabel={`${PERM_LABELS[k]}: ${AUDIENCE_LABELS[value.permissions[k]]}`}
              style={({ pressed }) => [s.row, { paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }, pressed && { opacity: 0.6 }]}>
              <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{PERM_LABELS[k]}</Text>
              <Text style={{ color: C.primary, fontWeight: '700' }}>{AUDIENCE_LABELS[value.permissions[k]]}</Text>
              <Ionicons name="chevron-expand" size={16} color={C.primary} />
            </Pressable>
          ))}
        </Card>
      )}

      {tab === 'moderation' && (
        <Card>
          <Toggle label="Approve posts first" value={value.requirePostApproval} onChange={(requirePostApproval) => set({ requirePostApproval })} />
          <Toggle label="Approve questions first" value={value.requireQuestionApproval} onChange={(requireQuestionApproval) => set({ requireQuestionApproval })} />
          <Toggle label="Allow anonymous questions" value={value.allowAnonymousQuestions} onChange={(allowAnonymousQuestions) => set({ allowAnonymousQuestions })} />
          <Toggle label="Keep deleted posts for review" value={value.retainDeletedContent} onChange={(retainDeletedContent) => set({ retainDeletedContent })} />
          <Toggle label="Quiet hours (9 PM – 7 AM)" value={!!value.quietHours}
            onChange={(on) => set({ quietHours: on ? { start: '21:00', end: '07:00', appliesTo: ['member'] } : null })} />
          <Label>Slow mode</Label>
          <Seg value={String(value.slowModeSeconds)} options={['0', '30', '60', '300']} labels={{ 0: 'Off', 30: '30s', 60: '1m', 300: '5m' }} onChange={(v) => set({ slowModeSeconds: Number(v) })} />
          <Label>Close replies after</Label>
          <Seg value={String(value.autoCloseCommentsAfterDays)} options={['null', '7', '14', '30']} labels={{ null: 'Never', 7: '7 days', 14: '14 days', 30: '30 days' }}
            onChange={(v) => set({ autoCloseCommentsAfterDays: v === 'null' ? null : Number(v) })} />
          <Label>Content filter</Label>
          <Seg value={value.contentFilter} options={['off', 'standard', 'strict']} labels={{ off: 'Off', standard: 'Standard', strict: 'Strict' }} onChange={(contentFilter) => set({ contentFilter })} />
        </Card>
      )}

      {picking && (
        <MenuSheet title={PERM_LABELS[picking]} onClose={() => setPicking(null)}
          items={AUDIENCES.map((a) => ({
            label: AUDIENCE_LABELS[a], icon: value.permissions[picking] === a ? 'radio-button-on' : 'radio-button-off',
            run: () => setPerm(picking, a),
          }))} />
      )}
    </View>
  );
}
