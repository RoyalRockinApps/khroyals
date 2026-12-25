/**
 * One newsletter issue, laid out like the school's Smore newsletter (app/royal-news/[id].tsx shows it): one white ruled
 * sheet on the newsletter's page color (theme.newsletter), with the school's colors in circles behind it; the issue's
 * title as a brush-script masthead and the date in a serif, both in the newsletter's accent; section headings in its
 * accent in italics; and each item's title in bold over centered text, with bold words and underlined links. Pictures
 * at their own shape. Reaching the end counts for the Planner card's A/B test. `IssueSheet` is the page alone, also drawn
 * smaller (`compact`) as the newsletter's paper in the Folder (src/schoolForms/Folder.tsx).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Image, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { isWritten, issueDate, logExperiment, type NewsBlock, type NewsletterIssue, type Span } from '../api/connect';
import { ReadingScroll } from '../Reading';
import { SCHOOL } from '../school';
import { NEWS, RuledLines, SERIF, useMastheadFont } from './paper';

const CONDENSED = Platform.select({
  ios: 'AvenirNextCondensed-MediumItalic', android: 'sans-serif-condensed',
  default: '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", sans-serif',
});
const INK = '#3A3A3A';
const LINK = '#1F5DB4';

export function IssueView({ issue, canEdit, header }: { issue: NewsletterIssue; canEdit: boolean; header?: ReactNode }) {
  return (
    <ReadingScroll doneLabel={`Back to ${SCHOOL.newsName}`} doneHref="/royal-news" background={NEWS.page}
      contentStyle={{ paddingHorizontal: 14, paddingTop: 0 }} onEnd={() => { logExperiment('royal_news_card', 'finished', issue.id); }}>
      {header}
      <IssueSheet issue={issue} canEdit={canEdit} />
    </ReadingScroll>
  );
}

/**
 * The issue's page: the school's colors in circles behind its ruled sheet. `compact` is the smaller one on the Folder's
 * paper: smaller type, its pictures part of the page (a tap opens the issue), and no links to the original or to change it.
 */
export function IssueSheet({ issue, canEdit = false, compact = false }: { issue: NewsletterIssue; canEdit?: boolean; compact?: boolean }) {
  const script = useMastheadFont();
  return (
    // Full width, so the circles stop at the screen's edges instead of making the page scroll sideways.
    <View style={[styles.stage, compact && small.stage]}>
      {/* The school's colors behind the sheet, as on the newsletter's page. */}
      {(compact ? SMALL_CIRCLES : CIRCLES).map((c, i) => (
        <View key={i} pointerEvents="none" style={[styles.circle, c, { backgroundColor: i === 1 ? SCHOOL.theme.dark : NEWS.accent }]} />
      ))}

      <Sheet compact={compact}>
        <Text accessibilityRole="header" style={[styles.masthead, compact && small.masthead, { color: NEWS.accent }, script]}>{issue.title}</Text>
        <Text style={[styles.date, compact && small.date, { color: NEWS.accent }]}>{issueDate(issue.sentOn)}</Text>
        {issue.blocks.map((b, i) => <Block key={i} b={b} compact={compact} />)}
        {!compact && !isWritten(issue) && (
          <Text style={styles.footLink} accessibilityRole="link" onPress={() => Linking.openURL(issue.sourceUrl)}>Open the original newsletter ›</Text>
        )}
        {!compact && isWritten(issue) && canEdit && (
          <Text style={styles.footLink} accessibilityRole="button"
            onPress={() => router.push({ pathname: '/royal-news/write', params: { id: issue.id } })}>Change this issue</Text>
        )}
      </Sheet>
    </View>
  );
}

/** Where the circles sit behind the sheet (the middle one in the school's dark color). */
const CIRCLES = [
  { width: 130, height: 130, left: -92, top: 64 },
  { width: 150, height: 150, right: 48, top: -6 },
  { width: 120, height: 120, right: -84, top: 548 },
];
const SMALL_CIRCLES = [
  { width: 80, height: 80, left: -56, top: 40 },
  { width: 90, height: 90, right: 30, top: -14 },
  { width: 74, height: 74, right: -50, top: 330 },
];

/** A white sheet of ruled paper, its lines running behind the words. */
function Sheet({ children, compact }: { children: ReactNode; compact: boolean }) {
  const [height, setHeight] = useState(0);
  return (
    <View style={[styles.sheet, compact && small.sheet]} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      <RuledLines height={height} />
      {children}
    </View>
  );
}

function Block({ b, compact }: { b: NewsBlock; compact: boolean }) {
  if (b.kind === 'heading') {
    return <Text style={[styles.heading, compact && small.heading, { color: NEWS.accent }]} accessibilityRole="header">{b.text}</Text>;
  }
  if (b.kind === 'image') return <Picture src={b.src} compact={compact} />;
  return (
    <View style={{ gap: compact ? 10 : 14, marginTop: compact ? 12 : 18 }}>
      {!!b.title && <Text style={[styles.itemTitle, compact && small.itemTitle]}>{b.title}</Text>}
      {b.paragraphs.map((p, i) => <Paragraph key={i} spans={p} compact={compact} />)}
    </View>
  );
}

function Paragraph({ spans, compact }: { spans: Span[]; compact: boolean }) {
  return (
    <Text style={[styles.body, compact && small.body]}>
      {spans.map((sp, i) => (
        <Text key={i} style={[sp.bold && { fontWeight: '800', color: '#2B2B2B' }, sp.href && { color: LINK, textDecorationLine: 'underline' }]}
          onPress={sp.href ? () => Linking.openURL(sp.href!) : undefined} accessibilityRole={sp.href ? 'link' : undefined}>
          {sp.text}
        </Text>
      ))}
    </Text>
  );
}

/** A picture at its own shape (tap to open it full size; on the Folder's paper a tap opens the issue instead). */
function Picture({ src, compact }: { src: string; compact: boolean }) {
  const [ratio, setRatio] = useState(4 / 3);
  // The picture's real shape (the web doesn't report it when it loads).
  useEffect(() => { Image.getSize(src, (w, h) => { if (w && h) setRatio(w / h); }, () => {}); }, [src]);
  if (compact) return <Image source={{ uri: src }} accessible accessibilityLabel="Newsletter picture" style={{ width: '100%', aspectRatio: ratio, borderRadius: 2, marginTop: 12 }} resizeMode="contain" />;
  return (
    <Pressable onPress={() => Linking.openURL(src)} accessibilityRole="imagebutton" accessibilityLabel="Newsletter picture, open full size"
      style={{ marginTop: 18 }}>
      <Image source={{ uri: src }} style={{ width: '100%', aspectRatio: ratio, borderRadius: 2 }} resizeMode="contain" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stage: { marginHorizontal: -14, paddingHorizontal: 14, paddingTop: 28, paddingBottom: 6, overflow: 'hidden' },
  circle: { position: 'absolute', borderRadius: 999 },
  sheet: { backgroundColor: '#fff', borderRadius: 3, paddingHorizontal: 22, paddingTop: 30, paddingBottom: 34, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  masthead: { fontSize: 50, lineHeight: 64, textAlign: 'center' },
  date: { fontFamily: SERIF, fontSize: 15, textAlign: 'center', marginTop: 4 },
  heading: { fontFamily: CONDENSED, fontStyle: 'italic', fontSize: 32, lineHeight: 40, textAlign: 'center', marginTop: 30 },
  itemTitle: { fontSize: 19, lineHeight: 25, fontWeight: '800', color: INK, textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 24, color: '#454545', textAlign: 'center' },
  footLink: { color: LINK, fontWeight: '700', textAlign: 'center', marginTop: 24 },
});

/** The Folder's paper: the same page, smaller. */
const small = StyleSheet.create({
  stage: { marginHorizontal: 0, paddingHorizontal: 10, paddingTop: 16, paddingBottom: 4 },
  sheet: { paddingHorizontal: 14, paddingTop: 18, paddingBottom: 22 },
  masthead: { fontSize: 34, lineHeight: 44 },
  date: { fontSize: 13, marginTop: 2 },
  heading: { fontSize: 24, lineHeight: 30, marginTop: 20 },
  itemTitle: { fontSize: 16, lineHeight: 22 },
  body: { fontSize: 14, lineHeight: 21 },
});
