/**
 * Draws the full-screen alert above whatever is on screen: an open menu, a photo, a date picker, the Folder, the phone's
 * share sheet. On an iPhone those are presented one at a time, and iOS refuses a second one while the first is up, so an
 * alert drawn as a Modal would wait unseen under it; there it goes in the app's window, on top of everything (React Native's
 * own messages still open over it). Android and the web stack Modals, so they keep one.
 */
import { useEffect, type ReactNode } from 'react';
import { Keyboard, Modal, Platform } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

export function OverEverything({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  // Whatever they were typing in is underneath now, and the keyboard would cover the answer buttons.
  useEffect(() => { Keyboard.dismiss(); }, []);
  if (Platform.OS === 'ios') return <FullWindowOverlay>{children}</FullWindowOverlay>;
  return <Modal visible animationType="fade" onRequestClose={onBack} statusBarTranslucent>{children}</Modal>;
}
