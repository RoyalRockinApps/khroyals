/**
 * Picking what to send from a chat's +: photos and videos from the library (several at once), a photo from the camera,
 * or a PDF. A photo goes up as a JPEG at most 2000 px on its long side; a video as the phone gives it (the iPhone
 * shrinks it to medium quality) up to VIDEO_MAX_SECONDS long; a PDF as it is. Up to CHAT_FILE_MAX_MB each, like the
 * bucket. The camera takes photos only: a video from it would need the microphone, which the app doesn't ask for.
 * Empty when cancelled or refused (with a message).
 */
import { Alert, Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File as DeviceFile } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { SCHOOL } from '../school';
import { CHAT_FILE_MAX_MB, VIDEO_MAX_SECONDS, type ChatFileMime, type PendingFile } from './files';

export type PickSource = 'library' | 'camera' | 'pdf';
const MAX = CHAT_FILE_MAX_MB * 1024 * 1024;
const LONG_SIDE = 2000;
const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
const key = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const sizeOf = (body: ArrayBuffer | Blob) => (body instanceof ArrayBuffer ? body.byteLength : body.size);

async function asJpeg(uri: string, width: number, height: number, name: string): Promise<PendingFile | null> {
  const k = Math.min(1, LONG_SIDE / Math.max(width || LONG_SIDE, height || LONG_SIDE));
  const ctx = ImageManipulator.manipulate(uri);
  if (k < 1) ctx.resize({ width: Math.round(width * k), height: Math.round(height * k) });
  const out = await (await ctx.renderAsync()).saveAsync({ compress: 0.82, format: SaveFormat.JPEG, base64: true });
  if (!out.base64) return null;
  const body = bytes(out.base64);
  if (body.byteLength > MAX) { Alert.alert('That photo is too big', `Pick one under ${CHAT_FILE_MAX_MB} MB.`); return null; }
  return { key: key(), kind: 'image', mimeType: 'image/jpeg', name: `${name.replace(/\.[^.]+$/, '') || 'Photo'}.jpg`, body,
    size: body.byteLength, width: out.width, height: out.height, preview: out.uri };
}

async function asVideo(asset: ImagePicker.ImagePickerAsset): Promise<PendingFile | null> {
  const seconds = asset.duration ? asset.duration / 1000 : undefined;
  if (seconds && seconds > VIDEO_MAX_SECONDS + 1) {
    Alert.alert('That video is too long', `Send a video up to ${VIDEO_MAX_SECONDS / 60} minutes long.`);
    return null;
  }
  if ((asset.fileSize ?? 0) > MAX) { Alert.alert('That video is too big', `Send one under ${CHAT_FILE_MAX_MB} MB, or a shorter clip.`); return null; }
  const mov = asset.mimeType === 'video/quicktime' || /\.mov$/i.test(asset.fileName ?? asset.uri);
  const mimeType: ChatFileMime = mov ? 'video/quicktime' : 'video/mp4';
  const body = Platform.OS === 'web' && asset.file ? asset.file : await new DeviceFile(asset.uri).arrayBuffer();
  if (sizeOf(body) > MAX) { Alert.alert('That video is too big', `Send one under ${CHAT_FILE_MAX_MB} MB, or a shorter clip.`); return null; }
  return { key: key(), kind: 'video', mimeType, name: asset.fileName || (mov ? 'Video.mov' : 'Video.mp4'), body, size: sizeOf(body),
    width: asset.width || undefined, height: asset.height || undefined, duration: seconds };
}

/** Up to `room` files from the chosen place. */
export async function pickChatFiles(source: PickSource, room: number): Promise<PendingFile[]> {
  if (room <= 0) return [];
  if (source === 'pdf') {
    const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf'], copyToCacheDirectory: true, multiple: false });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return [];
    if ((asset.size ?? 0) > MAX) { Alert.alert('That file is too big', `Pick one under ${CHAT_FILE_MAX_MB} MB.`); return []; }
    const body = Platform.OS === 'web' && asset.file ? asset.file : await new DeviceFile(asset.uri).arrayBuffer();
    if (sizeOf(body) > MAX) { Alert.alert('That file is too big', `Pick one under ${CHAT_FILE_MAX_MB} MB.`); return []; }
    return [{ key: key(), kind: 'pdf', mimeType: 'application/pdf', name: asset.name, body, size: sizeOf(body) }];
  }
  if (source === 'camera') {
    if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      Alert.alert('Camera is off', `Allow camera access for ${SCHOOL.appName} in Settings to take a photo.`);
      return [];
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
    const asset = result.canceled ? null : result.assets[0];
    const photo = asset ? await asJpeg(asset.uri, asset.width, asset.height, asset.fileName ?? 'Photo') : null;
    return photo ? [photo] : [];
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'], quality: 1, allowsMultipleSelection: room > 1, selectionLimit: room,
    videoExportPreset: ImagePicker.VideoExportPreset.MediumQuality,
  });
  if (result.canceled) return [];
  const picked: PendingFile[] = [];
  for (const asset of result.assets.slice(0, room)) {
    const f = asset.type === 'video' ? await asVideo(asset) : await asJpeg(asset.uri, asset.width, asset.height, asset.fileName ?? 'Photo');
    if (f) picked.push(f);
  }
  return picked;
}
