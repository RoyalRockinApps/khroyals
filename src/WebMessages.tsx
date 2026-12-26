/**
 * Shows the app's messages (Alert.alert) in a browser, where React Native shows nothing: the one place for the whole
 * app, so screens keep calling Alert.alert. A Modal made only while there's a message, so it opens over whatever is on
 * screen, a sheet or a critical alert included, and an alert that comes later opens over it. Nothing on a phone.
 */
import { useSyncExternalStore } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { C } from './ui';
import { answerMessage, currentMessage, onMessage, showMessage } from './webMessage';

if (Platform.OS === 'web') Alert.alert = showMessage;

export function WebMessages() {
  const m = useSyncExternalStore(onMessage, currentMessage, () => null);
  if (Platform.OS !== 'web' || !m) return null;
  const stacked = m.buttons.length > 2;
  return (
    // No fade: until one ends, Escape would go to what's underneath, a critical alert say.
    <Modal key={m.id} visible transparent animationType="none" onRequestClose={() => answerMessage(m.id)}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: 'rgba(15,23,42,0.5)' }}>
        <View accessibilityRole="alert" style={{ width: '100%', maxWidth: 380, maxHeight: '80%', borderRadius: 16, backgroundColor: '#fff', padding: 20, gap: 8 }}>
          {!!m.title && <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{m.title}</Text>}
          {!!m.body && <ScrollView style={{ flexGrow: 0 }}><Text style={{ fontSize: 16, lineHeight: 22, color: C.ink }}>{m.body}</Text></ScrollView>}
          <View style={{ flexDirection: stacked ? 'column' : 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            {m.buttons.map((b, i) => {
              const quiet = b.style === 'cancel', color = b.style === 'destructive' ? C.danger : C.primary;
              return (
                <Pressable key={i} accessibilityRole="button" onPress={() => answerMessage(m.id, b)}
                  style={({ pressed }) => ({ minHeight: 44, minWidth: 88, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderRadius: 10,
                    borderWidth: 1, borderColor: quiet ? C.outline : color, backgroundColor: quiet ? 'transparent' : color, opacity: pressed ? 0.8 : 1 })}>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: quiet ? C.primary : '#fff' }}>{b.text ?? 'OK'}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}
