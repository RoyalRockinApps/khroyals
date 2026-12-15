/**
 * Picking a file of daily verses for Daily verse → Load verses from a file (app/announcements/verses.tsx): a spreadsheet
 * saved as CSV or tab-separated text, read on the device (src/devotion/verseFile.ts reads its rows). The file itself is
 * never uploaded: only the verses go to the database. Null when cancelled or refused (with a message).
 */
import { Alert, Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File as DeviceFile } from 'expo-file-system';
import { extOf } from '../study/cardFile';
import { VERSE_FILE_EXTS, VERSE_FILE_MAX_KB } from './verseFile';

export async function pickVerseFile(): Promise<{ name: string; text: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['text/csv', 'text/comma-separated-values', 'text/tab-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain', 'text/*'],
    copyToCacheDirectory: true, multiple: false,
  });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  if (!(VERSE_FILE_EXTS as readonly string[]).includes(extOf(asset.name))) {
    Alert.alert('Pick a CSV file', 'In your spreadsheet, choose File → Save As (or Download) → CSV, then pick that file.');
    return null;
  }
  if ((asset.size ?? 0) > VERSE_FILE_MAX_KB * 1024) {
    Alert.alert('That file is too big', 'Split it into smaller files (a month or a quarter each) and load each one.');
    return null;
  }
  const text = Platform.OS === 'web' && asset.file ? await asset.file.text() : await new DeviceFile(asset.uri).text();
  return { name: asset.name, text };
}
