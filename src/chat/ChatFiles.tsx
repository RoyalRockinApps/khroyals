/**
 * A message's photos, videos and PDFs inside its bubble (`ChatFiles`; every chat's bubbles draw it, ChatBubbles.tsx),
 * and the files picked to send above the message box (`PendingFiles`). A photo opens full screen (the Folder's
 * ImageViewer), a video plays full screen with the phone's controls, a PDF opens in the in-app browser.
 */
import { useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { ImageViewer, openLink } from '../schoolForms/AttachmentViews';
import type { FolderAttachment } from '../api/connect';
import { C, s } from '../ui';
import { durationLabel, type ChatFile, type PendingFile } from './files';
import { useChatFileUrls } from './fileUrls';

const WIDE = 228;
const SQUARE = 110;

const asPicture = (f: ChatFile): FolderAttachment =>
  ({ id: f.path, kind: 'image', path: f.path, url: null, name: f.name, width: f.width ?? null, height: f.height ?? null });

export function ChatFiles({ files }: { files: ChatFile[] }) {
  const urls = useChatFileUrls(files.map((f) => f.path));
  const [open, setOpen] = useState<number | null>(null);
  const [playing, setPlaying] = useState<ChatFile | null>(null);
  if (!files.length) return null;
  const photos = files.filter((f) => f.kind === 'image');
  const videos = files.filter((f) => f.kind === 'video');
  const pdfs = files.filter((f) => f.kind === 'pdf');
  return (
    <View style={{ gap: 6 }}>
      {photos.length === 1 ? (
        <Photo f={photos[0]} uri={urls[photos[0].path]} width={WIDE} onPress={() => setOpen(0)} />
      ) : photos.length > 1 && (
        <View style={[s.row, { flexWrap: 'wrap', gap: 6, width: SQUARE * 2 + 6 }]}>
          {photos.map((f, i) => <Photo key={f.path} f={f} uri={urls[f.path]} width={SQUARE} square onPress={() => setOpen(i)} />)}
        </View>
      )}
      {videos.map((f) => (
        <Pressable key={f.path} onPress={() => setPlaying(f)} accessibilityRole="button"
          accessibilityLabel={`Play the video${durationLabel(f.duration) ? `, ${durationLabel(f.duration)} long` : ''}`}
          style={({ pressed }) => [{ width: WIDE, height: Math.round(WIDE * 0.6), borderRadius: 14, backgroundColor: '#111827',
            alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.85 }]}>
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: '#ffffff33', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="play" size={28} color="#fff" style={{ marginLeft: 3 }} />
          </View>
          <View style={[s.row, { position: 'absolute', left: 10, bottom: 8, gap: 4 }]}>
            <Ionicons name="videocam" size={14} color="#fff" />
            {!!durationLabel(f.duration) && <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12 }}>{durationLabel(f.duration)}</Text>}
          </View>
        </Pressable>
      ))}
      {pdfs.map((f) => (
        <Pressable key={f.path} onPress={() => { const u = urls[f.path]; if (u) openLink(u); }} accessibilityRole="link"
          accessibilityLabel={`Open the PDF: ${f.name}`}
          style={({ pressed }) => [{ width: WIDE, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.card, borderRadius: 12,
            borderWidth: 1, borderColor: C.outline, padding: 10 }, pressed && { opacity: 0.8 }]}>
          <View style={{ width: 36, height: 36, borderRadius: 9, backgroundColor: '#FEE4E2', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="document-text" size={20} color="#B42318" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: C.ink }} numberOfLines={2}>{f.name}</Text>
            <Text style={{ color: C.muted, fontSize: 12 }}>PDF · tap to open</Text>
          </View>
        </Pressable>
      ))}
      <ImageViewer pictures={photos.map(asPicture)} urls={urls} index={open} onIndex={setOpen} />
      {playing && <VideoScreen uri={urls[playing.path]} name={playing.name} onClose={() => setPlaying(null)} />}
    </View>
  );
}

function Photo({ f, uri, width, square, onPress }: { f: ChatFile; uri?: string; width: number; square?: boolean; onPress: () => void }) {
  const ratio = f.width && f.height ? f.height / f.width : 0.75;
  const height = square ? width : Math.min(Math.round(width * ratio), 300);
  return (
    <Pressable onPress={onPress} accessibilityRole="imagebutton" accessibilityLabel={`${f.name}. Open full screen`}
      style={({ pressed }) => [{ width, height, borderRadius: 14, overflow: 'hidden', backgroundColor: C.line, alignItems: 'center',
        justifyContent: 'center' }, pressed && { opacity: 0.85 }]}>
      {uri ? <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" /> : <ActivityIndicator color={C.muted} />}
    </Pressable>
  );
}

/** A video full screen, playing with the phone's own controls. */
function VideoScreen({ uri, name, onClose }: { uri?: string; name: string; onClose: () => void }) {
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={[s.row, { justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: Platform.OS === 'ios' ? 54 : 16, paddingBottom: 8 }]}>
          <Text style={{ color: '#fff', fontWeight: '700', flex: 1 }} numberOfLines={1}>{name}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12}>
            <Ionicons name="close" size={30} color="#fff" />
          </Pressable>
        </View>
        {uri ? <Player uri={uri} label={name} /> : <ActivityIndicator color="#fff" style={{ flex: 1 }} />}
      </View>
    </Modal>
  );
}

function Player({ uri, label }: { uri: string; label: string }) {
  const player = useVideoPlayer(uri, (p) => { p.play(); });
  return (
    <View style={{ flex: 1, paddingBottom: 24 }} accessibilityLabel={label}>
      <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls allowsPictureInPicture={false} />
    </View>
  );
}

/** The files picked to send, above the message box: a photo's preview, or what it is; × takes one off. */
export function PendingFiles({ files, onRemove, busy }: { files: PendingFile[]; onRemove: (key: string) => void; busy?: boolean }) {
  if (!files.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 6, paddingRight: 6 }}>
      {files.map((f) => (
        <View key={f.key} style={{ width: 64, height: 64 }}>
          <View style={{ flex: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: f.kind === 'video' ? '#111827' : f.kind === 'pdf' ? '#FEE4E2' : C.line,
            alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1 }}>
            {f.kind === 'image' && f.preview
              ? <Image source={{ uri: f.preview }} style={{ width: '100%', height: '100%' }} accessibilityLabel={f.name} />
              : <Ionicons name={f.kind === 'video' ? 'videocam' : 'document-text'} size={24} color={f.kind === 'video' ? '#fff' : '#B42318'} />}
            {f.kind !== 'image' && (
              <Text style={{ fontSize: 9, fontWeight: '700', color: f.kind === 'video' ? '#fff' : '#B42318', paddingHorizontal: 3 }} numberOfLines={1}>
                {f.kind === 'video' ? durationLabel(f.duration) ?? 'Video' : f.name}
              </Text>
            )}
          </View>
          {!busy && (
            <Pressable onPress={() => onRemove(f.key)} accessibilityRole="button" accessibilityLabel={`Take off ${f.name}`} hitSlop={8}
              style={{ position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: C.ink,
                alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: C.card }}>
              <Ionicons name="close" size={13} color="#fff" />
            </Pressable>
          )}
        </View>
      ))}
    </ScrollView>
  );
}
