/**
 * Copies the phone makes while someone picks or shares a file: a doctor's note, a photo made smaller, a class's work
 * zipped for the Share sheet. They're needed for a moment, but the phone keeps them until it runs short of room, so they
 * go the next time the app starts and when the account leaves (src/accountCleanup.ts). Nothing of the kind on the web.
 */
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

/** Files made to be shared go here. */
const SHARED = 'Shared';
/** Where expo-document-picker, expo-image-picker and expo-image-manipulator put theirs. */
const FOLDERS = ['DocumentPicker', 'ImagePicker', 'ImageManipulator', SHARED];

/** An empty file to write what's being shared into. */
export function fileToShare(name: string): File {
  const folder = new Directory(Paths.cache, SHARED);
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, name);
  file.create({ overwrite: true });
  return file;
}

export function clearTempFiles() {
  if (Platform.OS === 'web') return;
  for (const name of FOLDERS) {
    try {
      const folder = new Directory(Paths.cache, name);
      if (folder.exists) folder.delete();
    } catch { /* in use: the next start gets it */ }
  }
}
