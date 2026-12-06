/**
 * The Folder (opened from the top of the Main Page, src/schoolForms/MainFolder.tsx): a two-pocket bi-fold folder in
 * the school's colors. Closed, its cover is the dark brand color with the school's shield, a red band and what's new
 * inside. It opens like a book when `open` turns true: the cover lifts from its right edge and swings over to the left
 * on its spine, inside up, leaving the edge of the left panel showing, and the right panel's pocket holds the papers.
 * When `open` turns false it swings shut again, then `onClosed`. `height` makes it taller (each paper then shows more of
 * its text), and `corners` puts buttons on the pocket's bottom corners once it's open (the Main Page's × and +).
 *
 * The papers are a stack: the newsletter's latest issue (the one the Planner links to) always on top first, the issue
 * itself, scrolling inside its paper; then the teachers' notes and class bulletins (newest first; a note is a yellow
 * sticky note; one with a picture shows it whole, filling the paper, so a flyer reads without a tap); then the forms to
 * sign. The papers
 * behind peek out above the top one, so it's clear there are more. Swipe sideways (or use the arrows) to go through
 * them; tap one to read it (and sign a form). Swipe a paper up, or tap its Remove, to take it out of the folder after
 * confirming (`onRemove`, `onRemoveNote`); the newsletter stays. A student's folder is `readOnly`: nothing comes out of
 * it, and its forms are for their parents to sign. With Reduce Motion on, it opens and shuts at once.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, type PanResponderGestureState } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getNewsletter, type FolderNote, type MyForm, type NewsletterIssue, type NewsletterSummary } from '../api/connect';
import { IssueSheet } from '../news/IssueView';
import { NEWS } from '../news/paper';
import { SCHOOL } from '../school';
import { Shield } from '../Shield';
import { C, ask } from '../ui';
import { attachmentLine } from './attachments';
import { coverLine } from './coverLine';
import { PaperPicture } from './AttachmentViews';
import { dueText } from './parts';

/** The folder's colors: the outside in the school's dark brand color, the inside in its main color, red trim. */
const OUTSIDE = SCHOOL.theme.dark;
const INSIDE = C.primary;
const TRIM = C.accent;
/** How much of the left panel shows once the folder is open. */
const FLAP = 22;
const HEIGHT = 400;
/** How far each paper behind the top one peeks out above it, and how many show. */
const PEEK = 7;
const BEHIND = 3;
const SIDEWAYS = 70;
const UP = 80;
/** A teacher's note is a yellow sticky note. */
const STICKY = '#FFF4B8';
const STICKY_EDGE = '#E9C33B';

type Paper = { kind: 'news'; issue: NewsletterSummary } | { kind: 'note'; note: FolderNote } | { kind: 'form'; form: MyForm };

/** How many more lines of a paper's text show in a folder taller than the usual (the Main Page's open view). */
const ExtraLines = createContext(0);

export function Folder({
  news, notes = [], forms, onRemove, onRemoveNote, onDragging, open = true, onClosed, onOpenPaper = (href) => router.push(href), onDark,
  height = HEIGHT, corners, readOnly = false,
}: {
  /** The newsletter's latest issue, always first (null when there's none). */
  news: NewsletterSummary | null;
  /** Teachers' notes and class bulletins in the folder, newest first. */
  notes?: FolderNote[];
  forms: MyForm[];
  /** Take a form out of the folder (already confirmed). */
  onRemove: (form: MyForm) => void;
  /** Take a note or bulletin out of the folder (already confirmed). */
  onRemoveNote?: (note: FolderNote) => void;
  /** A paper is being dragged: the screen around it shouldn't scroll. */
  onDragging?: (on: boolean) => void;
  /** Open (the cover swings over) or shut (it swings back, then `onClosed`). */
  open?: boolean;
  onClosed?: () => void;
  /** Go to a paper's screen (the Main Page closes its overlay first). */
  onOpenPaper?: (href: Href) => void;
  /** Over a dark background (the Main Page's overlay): the paper count and arrows in white. */
  onDark?: boolean;
  /** How tall the folder is (taller shows more of each paper). */
  height?: number;
  /** Buttons on the pocket's bottom corners once it's open (the Main Page's × and +). */
  corners?: { left?: ReactNode; right?: ReactNode };
  /** A student's folder: papers can't be removed, and forms are for their parents to sign. */
  readOnly?: boolean;
}) {
  const papers = useMemo<Paper[]>(() => [
    ...(news ? [{ kind: 'news', issue: news } as const] : []),
    ...notes.map((note) => ({ kind: 'note', note }) as const),
    ...forms.map((form) => ({ kind: 'form', form }) as const),
  ], [news, notes, forms]);
  const [opening] = useState(() => new Animated.Value(0));
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const at = papers.length ? Math.min(index, papers.length - 1) : 0;
  const closed = useRef(onClosed);
  useEffect(() => { closed.current = onClosed; });
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!active) return;
      Animated.timing(opening, {
        toValue: open ? 1 : 0, delay: reduce || !open ? 0 : 250, duration: reduce ? 0 : open ? 1100 : 650,
        easing: Easing.inOut(Easing.cubic), useNativeDriver: true,
      }).start(({ finished }) => {
        if (!active || !finished) return;
        setReady(open);
        if (!open) closed.current?.();
      });
    });
    return () => { active = false; opening.stopAnimation(); };
  }, [opening, open]);
  // Papers are in reach once it's open; the cover is drawn while it opens and again while it swings shut.
  const settled = ready && open;

  const page = Math.max(0, width - FLAP);   // the right panel, where the papers are
  const toSign = forms.length;
  const unread = notes.filter((n) => !n.readAt).length;
  // The cover lifts from its right edge and swings over to the left on its spine: the outside, darkening as it turns
  // edge-on, then its inside, lightening as it settles on the left, where only the left panel's edge stays in view.
  // Its shadow lifts off the papers as it goes.
  const cover = {
    width,
    transformOrigin: 'left center',
    opacity: opening.interpolate({ inputRange: [0, 0.88, 1], outputRange: [1, 1, 0] }),
    transform: [
      { perspective: 1600 },
      { translateX: opening.interpolate({ inputRange: [0, 1], outputRange: [0, FLAP] }) },
      { rotateY: opening.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-180deg'] }) },
    ],
  } as const;
  const outsideUp = { opacity: opening.interpolate({ inputRange: [0, 0.5, 0.501, 1], outputRange: [1, 1, 0, 0] }) };
  const insideUp = { opacity: opening.interpolate({ inputRange: [0, 0.5, 0.501, 1], outputRange: [0, 0, 1, 1] }) };
  const shadeOutside = { opacity: opening.interpolate({ inputRange: [0, 0.5], outputRange: [0, 0.55], extrapolate: 'clamp' }) };
  const shadeInside = { opacity: opening.interpolate({ inputRange: [0.5, 1], outputRange: [0.55, 0], extrapolate: 'clamp' }) };
  const shadow = { opacity: opening.interpolate({ inputRange: [0, 0.15, 0.6], outputRange: [0, 0.35, 0], extrapolate: 'clamp' }) };

  const go = (by: number) => setIndex((i) => (papers.length ? (Math.min(i, papers.length - 1) + by + papers.length) % papers.length : 0));

  return (
    <View style={styles.container}>
      <View style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {/* The left panel, folded open: only its edge, with a corner of its pocket. */}
        <View style={styles.flap}><Pocket side="right" /></View>

        {/* The right panel: the stack of papers, tucked into its pocket. */}
        <View style={[styles.panel, { left: FLAP }]} pointerEvents={settled ? 'box-none' : 'none'} accessibilityElementsHidden={!settled}
          importantForAccessibility={settled ? 'auto' : 'no-hide-descendants'}>
          {page > 0 && (papers.length === 0 ? (
            <View style={[styles.slot, styles.paper, { alignItems: 'center', justifyContent: 'center' }]}>
              <Ionicons name="checkmark-circle-outline" size={40} color={INSIDE} />
              <Text style={styles.title}>Your folder is clear</Text>
              <Text style={styles.details}>{readOnly ? 'Class bulletins and forms for your parents will appear here.'
                : 'New forms, notes and class bulletins from the school will appear here.'}</Text>
            </View>
          ) : (
            <ExtraLines.Provider value={Math.max(0, Math.floor((height - HEIGHT) / 22))}>
              <Stack key={paperKey(papers[at])} papers={papers} at={at} page={page} height={height} onGo={go} onRemove={onRemove}
                onRemoveNote={onRemoveNote ?? (() => {})} onDragging={onDragging} onOpen={onOpenPaper} readOnly={readOnly} />
            </ExtraLines.Provider>
          ))}
          <Pocket />
          {!settled && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dark, shadow]} />}
        </View>
        <View pointerEvents="none" style={[styles.crease, { left: FLAP - 1 }]} />
        {settled && corners?.left && <View pointerEvents="box-none" style={[styles.corner, { left: FLAP + 12 }]}>{corners.left}</View>}
        {settled && corners?.right && <View pointerEvents="box-none" style={[styles.corner, { right: 12, alignItems: 'flex-end' }]}>{corners.right}</View>}

        {/* The cover: outside up until it's edge-on, then inside up (turned so it reads the right way round). */}
        {!settled && width > 0 && (
          <Animated.View pointerEvents="none" style={[styles.cover, cover]}>
            <Animated.View style={[styles.face, styles.outside, outsideUp]}>
              <View style={styles.spine} />
              <View style={styles.band} />
              <View style={{ alignItems: 'center', gap: 8 }}>
                <Shield size={88} />
                <Text style={styles.coverTitle}>Class Folder</Text>
                <Text style={styles.coverCount}>{coverLine(toSign, unread, readOnly)}</Text>
              </View>
              <Animated.View style={[StyleSheet.absoluteFill, styles.dark, shadeOutside]} />
            </Animated.View>
            <Animated.View style={[styles.face, styles.inside, insideUp, { transform: [{ rotateY: '180deg' }] }]}>
              <Pocket side="right" />
              <Animated.View style={[StyleSheet.absoluteFill, styles.dark, shadeInside]} />
            </Animated.View>
          </Animated.View>
        )}
      </View>

      {settled && papers.length > 1 && (
        <View style={styles.navigation}>
          <Pressable accessibilityRole="button" accessibilityLabel="Previous paper" onPress={() => go(-1)} style={{ padding: 12 }}>
            <Ionicons name="chevron-back" size={24} color={onDark ? '#fff' : INSIDE} />
          </Pressable>
          <View style={{ alignItems: 'center', flex: 1 }}>
            <Text style={[styles.meta, styles.center, onDark && styles.onDark]}>{at + 1} of {papers.length} papers</Text>
            <Text style={[styles.meta, styles.center, { fontSize: 12 }, onDark && styles.onDark]}>
              {readOnly ? 'Swipe sideways for the next' : 'Swipe sideways for the next · swipe a paper up to remove it'}
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Next paper" onPress={() => go(1)} style={{ padding: 12 }}>
            <Ionicons name="chevron-forward" size={24} color={onDark ? '#fff' : INSIDE} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const paperKey = (p: Paper) => (p.kind === 'news' ? `news:${p.issue.id}` : p.kind === 'note' ? `note:${p.note.id}` : `form:${p.form.id}`);
const edgeColor = (p: Paper) => (p.kind === 'news' ? TRIM : p.kind === 'note' ? (p.note.kind === 'note' ? STICKY_EDGE : OUTSIDE) : INSIDE);

/** The top paper, which moves with a swipe, and the papers behind it peeking out above. */
function Stack({ papers, at, page, height, onGo, onRemove, onRemoveNote, onDragging, onOpen, readOnly }: {
  papers: Paper[]; at: number; page: number; height: number; onGo: (by: number) => void; onRemove: (form: MyForm) => void;
  onRemoveNote: (note: FolderNote) => void; onDragging?: (on: boolean) => void; onOpen: (href: Href) => void; readOnly: boolean;
}) {
  const top = papers[at];
  const [pan] = useState(() => new Animated.ValueXY());
  // The latest callbacks, for the gesture made once per top paper.
  const calls = useRef({ onGo, onRemove, onRemoveNote, onDragging });
  calls.current = { onGo, onRemove, onRemoveNote, onDragging };
  // A drag isn't a tap (on the web a paper still hears the tap that ends a swipe).
  const dragged = useRef(false);
  const tapped = (open: () => void) => () => { if (dragged.current) dragged.current = false; else open(); };
  const back = () => Animated.spring(pan, { toValue: { x: 0, y: 0 }, friction: 6, useNativeDriver: false }).start();
  const remove = (form: MyForm) => {
    const unsigned = form.children.some((c) => !c.response);
    ask('Remove this form from your folder?',
      `${form.title}. ${unsigned ? 'It isn’t signed yet, and the school still sees it as not signed. ' : ''}You can put it back from Done & removed for 30 days.`,
      'Remove', () => Animated.timing(pan, { toValue: { x: 0, y: -height }, duration: 220, useNativeDriver: false })
        .start(() => calls.current.onRemove(form)));
  };
  const removeNote = (note: FolderNote) => {
    ask(`Remove this ${note.kind === 'note' ? 'note' : 'bulletin'} from your folder?`,
      `${note.title || `From ${note.from}`}. You can put it back from Done & removed for 30 days.`,
      'Remove', () => Animated.timing(pan, { toValue: { x: 0, y: -height }, duration: 220, useNativeDriver: false })
        .start(() => calls.current.onRemoveNote(note)));
  };
  const release = (g: PanResponderGestureState) => {
    calls.current.onDragging?.(false);
    // Up: far enough, or a quick flick (a read-only folder's papers just settle back).
    if (-g.dy > Math.abs(g.dx) && (-g.dy > UP || (g.vy < -0.8 && -g.dy > 30))) {
      back();
      if (readOnly) return;
      if (top.kind === 'form') remove(top.form);
      else if (top.kind === 'note') removeNote(top.note);
    } else if (papers.length > 1 && (Math.abs(g.dx) > SIDEWAYS || Math.abs(g.vx) > 0.8)) {
      const by = g.dx < 0 ? 1 : -1;
      Animated.timing(pan, { toValue: { x: g.dx < 0 ? -page : page, y: 0 }, duration: 180, useNativeDriver: false })
        .start(() => calls.current.onGo(by));
    } else {
      back();
    }
  };
  const responder = useMemo(() => PanResponder.create({
    // Clearly sideways, or clearly up; leave taps to the paper and downward drags to the screen. The newsletter can't be
    // removed, and it scrolls up and down inside its paper.
    onMoveShouldSetPanResponderCapture: (_, g) => (Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2)
      || (!readOnly && top.kind !== 'news' && g.dy < -12 && -g.dy > Math.abs(g.dx) * 1.2),
    onPanResponderGrant: () => { dragged.current = true; calls.current.onDragging?.(true); },
    onPanResponderMove: (_, g) => pan.setValue({ x: g.dx, y: Math.min(0, g.dy) }),
    onPanResponderRelease: (_, g) => release(g),
    onPanResponderTerminate: () => { calls.current.onDragging?.(false); back(); },
    onPanResponderTerminationRequest: () => false,
  }), [top, papers.length, page, readOnly]);

  const behind = Array.from({ length: Math.min(BEHIND, papers.length - 1) }, (_, k) => k + 1);
  const tilt = pan.x.interpolate({ inputRange: [-page, 0, page], outputRange: ['-10deg', '0deg', '10deg'] });
  const lifted = pan.y.interpolate({ inputRange: [-UP * 1.5, 0], outputRange: [0.55, 1], extrapolate: 'clamp' });

  return (
    <>
      {/* Back to front: the papers behind, each a little higher, narrower and further right, so their edges show. */}
      {behind.reverse().map((k) => (
        <View key={k} pointerEvents="none" style={[styles.slot, styles.paper, styles.behind,
          { transform: [{ translateY: -PEEK * k }, { translateX: 3 * k }, { scaleX: 1 - 0.03 * k }] }]}>
          <View style={[styles.edge, { backgroundColor: edgeColor(papers[(at + k) % papers.length]) }]} />
        </View>
      ))}
      {papers.length - 1 > BEHIND && (
        <View pointerEvents="none" style={styles.more}><Text style={styles.moreText}>+{papers.length - 1 - BEHIND} more</Text></View>
      )}
      <Animated.View {...responder.panHandlers} style={[styles.slot, { opacity: lifted, transform: [{ translateX: pan.x }, { translateY: pan.y }, { rotate: tilt }] }]}>
        {top.kind === 'news'
          ? <NewsPaper issue={top.issue} place={`${at + 1} of ${papers.length}`} onOpen={tapped(() => onOpen(`/royal-news/${top.issue.id}`))} />
          : top.kind === 'note'
            ? <NotePaper note={top.note} place={`${at + 1} of ${papers.length}`} onOpen={tapped(() => onOpen(`/forms/note/${top.note.id}` as Href))}
                onRemove={readOnly ? undefined : tapped(() => removeNote(top.note))} />
            : <FormPaper form={top.form} place={`${at + 1} of ${papers.length}`} onOpen={tapped(() => onOpen(`/forms/${top.form.id}`))}
                onRemove={readOnly ? undefined : tapped(() => remove(top.form))} />}
      </Animated.View>
    </>
  );
}

/** The issues the Folder has shown this session, so going back to the newsletter's paper shows it at once. */
const issues = new Map<string, NewsletterIssue>();

/** An issue's content: what was shown before at once, then fresh from the server (it may have been changed). */
function useIssue(summary: NewsletterSummary): NewsletterIssue {
  const [issue, setIssue] = useState<NewsletterIssue | null>(() => issues.get(summary.id) ?? null);
  useEffect(() => {
    let on = true;
    getNewsletter(summary.id).then((i) => { if (!i) return; issues.set(i.id, i); if (on) setIssue(i); }).catch(() => {});
    return () => { on = false; };
  }, [summary.id]);
  // Its masthead and date until the rest comes.
  return issue ?? { ...summary, blocks: [] };
}

/**
 * The newsletter's latest issue, always first: the issue itself (the page from src/news/IssueView.tsx, smaller), scrolling
 * inside the paper so it reads top to bottom without leaving the folder. Tapping it opens the issue full size.
 */
function NewsPaper({ issue, place, onOpen }: { issue: NewsletterSummary; place: string; onOpen: () => void }) {
  const full = useIssue(issue);
  return (
    <View style={[styles.paper, styles.newsPaper]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Read ${SCHOOL.newsName}: ${issue.title}, paper ${place}`} onPress={onOpen}
        style={({ pressed }) => [styles.paperTop, styles.newsTop, pressed && { opacity: 0.85 }]}>
        <View style={[styles.row, { gap: 8 }]}>
          <Ionicons name="newspaper-outline" size={22} color={TRIM} />
          <Text style={[styles.kickerDark, { color: TRIM }]}>{SCHOOL.newsName.toUpperCase()}</Text>
        </View>
        <Text style={styles.counter}>{place}</Text>
      </Pressable>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 76 }} nestedScrollEnabled>
        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open ${issue.title} full size`}>
          <IssueSheet issue={full} compact />
        </Pressable>
      </ScrollView>
    </View>
  );
}

/**
 * A form to sign, with Remove at its top right (beside the part you tap, not in it). Without `onRemove` (a student's
 * folder) it can't be removed, and it says their parents sign it.
 */
function FormPaper({ form, place, onOpen, onRemove }: { form: MyForm; place: string; onOpen: () => void; onRemove?: () => void }) {
  const extra = useContext(ExtraLines);
  return (
    <View style={styles.sheet}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${form.title}, paper ${place}`}
        onPress={onOpen} style={({ pressed }) => [styles.paper, pressed && { opacity: 0.85 }]}>
        <View style={[styles.row, { gap: 8 }]}>
          <Ionicons name="document-text-outline" size={26} color={INSIDE} />
          <Text style={styles.counter}>{place}</Text>
        </View>
        <Text style={styles.title} numberOfLines={3}>{form.title}</Text>
        <Text style={styles.meta}>{[form.sentTo, dueText(form)].filter(Boolean).join(' · ')}</Text>
        <View style={styles.rule} />
        <Text style={styles.details} numberOfLines={3 + extra}>{form.details}</Text>
        {onRemove
          ? <Text style={styles.children} numberOfLines={2}>{form.children.map((child) => child.name).join(', ')}</Text>
          : <Text style={styles.children}>For your parents to sign</Text>}
        <Text style={styles.open}>{onRemove ? 'Tap to open and sign ↗' : 'Tap to read it ↗'}</Text>
      </Pressable>
      {onRemove && (
        <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove ${form.title} from your folder`} hitSlop={10}
          style={({ pressed }) => [styles.row, styles.remove, pressed && { opacity: 0.6 }]}>
          <Ionicons name="trash-outline" size={17} color={C.danger} />
          <Text style={{ color: C.danger, fontWeight: '700', fontSize: 13 }}>Remove</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * A teacher's note (a yellow sticky note: who it's from and which child it's about) or a class bulletin (a sheet headed
 * with its classes), New until it's opened, with Remove at its top right (none in a student's folder). With a picture, the
 * first one fills the paper, whole (a flyer reads top to bottom), and the words take what room is left under it
 * (`PaperPicture`, src/schoolForms/AttachmentViews.tsx); otherwise the words, and a line for its PDFs and links.
 */
function NotePaper({ note, place, onOpen, onRemove }: { note: FolderNote; place: string; onOpen: () => void; onRemove?: () => void }) {
  const extra = useContext(ExtraLines);
  const sticky = note.kind === 'note';
  const picture = !!note.attachments?.some((a) => a.kind === 'image');
  const tint = sticky ? '#8A6A00' : OUTSIDE;
  const kicker = sticky ? 'TEACHER’S NOTE' : 'CLASS BULLETIN';
  const about = sticky ? `From ${note.from} · about ${note.children.join(' and ')}` : note.classes.join(', ');
  const day = new Date(note.sentAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const words = [styles.details, sticky && { fontSize: 16, lineHeight: 23 }];
  return (
    <View style={styles.sheet}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Read ${sticky ? 'the note' : 'the bulletin'}${note.title ? `: ${note.title}` : ''}, paper ${place}`}
        onPress={onOpen} style={({ pressed }) => [styles.paper, picture && styles.flyer, sticky && { backgroundColor: STICKY, borderRadius: 2 }, pressed && { opacity: 0.85 }]}>
        {!sticky && <View style={[styles.edge, { backgroundColor: OUTSIDE, position: 'absolute', top: 0, left: 0, right: 0 }]} />}
        <View style={[styles.row, { gap: 8, paddingRight: 80 }]}>
          <Ionicons name={sticky ? 'create-outline' : 'megaphone-outline'} size={22} color={tint} />
          <Text style={[styles.kickerDark, { color: tint, flexShrink: 1 }]} numberOfLines={1}>{kicker}</Text>
        </View>
        <View style={[styles.row, { gap: 8 }]}>
          {!note.readAt && (
            <View style={{ paddingHorizontal: 7, paddingVertical: 1, borderRadius: 999, backgroundColor: TRIM }}>
              <Text style={{ color: '#fff', fontWeight: '900', fontSize: 11 }}>NEW</Text>
            </View>
          )}
          <Text style={[styles.meta, { flex: 1 }]} numberOfLines={picture ? 1 : 2}>{[about, day].filter(Boolean).join(' · ')}</Text>
        </View>
        {!!note.title && <Text style={[styles.title, picture && styles.flyerTitle]} numberOfLines={picture ? 1 : 2}>{note.title}</Text>}
        {picture ? (
          <PaperPicture attachments={note.attachments ?? []} body={note.body} textStyle={words} lineHeight={sticky ? 23 : 21} />
        ) : (
          <>
            <View style={[styles.rule, sticky && { backgroundColor: 'rgba(138, 106, 0, 0.25)' }]} />
            <Text style={words} numberOfLines={Math.max(2, (note.title ? 4 : 6) + extra - (note.attachments?.length ? 1 : 0))}>{note.body}</Text>
            {!!note.attachments?.length && (
              <View style={[styles.row, { gap: 6 }]}>
                <Ionicons name="attach" size={16} color={C.muted} />
                <Text style={[styles.meta, { fontWeight: '700', flex: 1 }]} numberOfLines={1}>{attachmentLine(note.attachments)}</Text>
              </View>
            )}
          </>
        )}
        {picture ? (
          <View style={[styles.row, { gap: 8 }]}>
            <Text style={[styles.meta, { flex: 1 }]} numberOfLines={1}>{sticky ? place : `From ${note.from} · ${place}`}</Text>
            <Text style={[styles.open, { color: tint, marginTop: 0 }]}>Tap to read it ↗</Text>
          </View>
        ) : (
          <>
            {!sticky && <Text style={styles.meta}>From {note.from} · {place}</Text>}
            <Text style={[styles.open, { color: tint }]}>Tap to read it ↗</Text>
          </>
        )}
      </Pressable>
      {onRemove && (
        <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove this ${sticky ? 'note' : 'bulletin'} from your folder`} hitSlop={10}
          style={({ pressed }) => [styles.row, styles.remove, picture && { top: 16 }, pressed && { opacity: 0.6 }]}>
          <Ionicons name="trash-outline" size={17} color={C.danger} />
          <Text style={{ color: C.danger, fontWeight: '700', fontSize: 13 }}>Remove</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * A folder pocket along the bottom of a panel: the dark color with a curved top edge trimmed in red, curving down toward
 * the spine (`side`: the right panel's on its left, the left panel's on its right).
 */
function Pocket({ side = 'left' }: { side?: 'left' | 'right' }) {
  const curve = side === 'left' ? 'borderTopLeftRadius' : 'borderTopRightRadius';
  return (
    <View pointerEvents="none" style={[styles.pocketTrim, { [curve]: 56 }]}>
      <View style={[styles.pocket, { [curve]: 54 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 12, marginBottom: 16 },
  // The folder itself isn't clipped, so the cover can swing out toward you; each panel clips its own papers and pocket.
  /** A button on one of the pocket's bottom corners, over the papers. */
  corner: { position: 'absolute', bottom: 16 },
  flap: { position: 'absolute', top: 0, bottom: 0, left: 0, width: FLAP, backgroundColor: INSIDE, overflow: 'hidden',
    borderTopLeftRadius: 14, borderBottomLeftRadius: 14 },
  panel: { position: 'absolute', top: 0, bottom: 0, right: 0, backgroundColor: INSIDE, overflow: 'hidden',
    borderTopRightRadius: 14, borderBottomRightRadius: 14 },
  dark: { backgroundColor: '#000' },
  crease: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: 'rgba(0, 0, 0, 0.28)' },
  pocketTrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 74, backgroundColor: TRIM },
  pocket: { position: 'absolute', left: 0, right: 0, bottom: 0, top: 3, backgroundColor: OUTSIDE },
  cover: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  face: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' },
  outside: { backgroundColor: OUTSIDE, alignItems: 'center', justifyContent: 'center',
    borderRadius: 14, borderTopLeftRadius: 4, borderBottomLeftRadius: 4 },
  inside: { backgroundColor: INSIDE, borderRadius: 4, borderTopLeftRadius: 14, borderBottomLeftRadius: 14 },
  spine: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 12, backgroundColor: 'rgba(0, 0, 0, 0.22)',
    borderRightWidth: 1, borderRightColor: 'rgba(255, 255, 255, 0.18)' },
  band: { position: 'absolute', left: 0, right: 0, bottom: 44, height: 10, backgroundColor: TRIM },
  coverTitle: { color: '#fff', fontSize: 22, fontWeight: '800' },
  coverCount: { color: 'rgba(255, 255, 255, 0.85)', fontSize: 15, fontWeight: '600' },
  // Where the top paper sits in the panel: room above it for the papers behind to peek out.
  slot: { position: 'absolute', left: 14, right: 14, top: 14 + PEEK * BEHIND, bottom: 14 },
  paper: { flex: 1, backgroundColor: '#FFFEFA', borderRadius: 4, padding: 20, paddingBottom: 84, gap: 10, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 4 },
  /** A paper with a picture: less around it, so the picture gets the room (just clear of the pocket at the bottom). */
  flyer: { paddingTop: 16, paddingHorizontal: 16, paddingBottom: 70, gap: 8 },
  flyerTitle: { fontSize: 19 },
  /** The newsletter's paper: its own page color edge to edge, under a strip saying what it is. */
  newsPaper: { padding: 0, paddingBottom: 0, gap: 0, backgroundColor: NEWS.page },
  newsTop: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10, backgroundColor: '#FFFEFA', borderTopWidth: 4, borderTopColor: TRIM },
  /** A paper with a button of its own beside the part you tap. */
  sheet: { flex: 1 },
  remove: { position: 'absolute', top: 20, right: 18, gap: 3 },
  behind: { padding: 0, backgroundColor: '#F3F0E6', borderWidth: 1, borderColor: 'rgba(0, 0, 0, 0.08)' },
  edge: { height: 4 },
  more: { position: 'absolute', right: 18, top: 6, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: OUTSIDE },
  moreText: { color: '#fff', fontWeight: '800', fontSize: 11 },
  row: { flexDirection: 'row', alignItems: 'center' },
  paperTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kickerDark: { fontWeight: '800', letterSpacing: 2, fontSize: 12 },
  counter: { color: C.muted, fontSize: 12 },
  title: { fontSize: 22, fontWeight: '800', color: C.ink },
  meta: { color: C.muted, fontSize: 13 },
  center: { textAlign: 'center' },
  onDark: { color: 'rgba(255, 255, 255, 0.85)' },
  rule: { height: 1, backgroundColor: '#DDD8CB' },
  details: { color: C.ink, lineHeight: 21 },
  children: { color: INSIDE, fontWeight: '600' },
  open: { color: INSIDE, fontWeight: '700', marginTop: 'auto' },
  navigation: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
