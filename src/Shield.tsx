/** The school's shield in a white circle with a ring in its color; it flies into the tab bar's Home button (gold-ringed) after sign-in. */
import { Image, View } from 'react-native';
import { C } from './ui';
import { SCHOOL } from './school';

export function Shield({ size }: { size: number }) {
  return (
    <View accessibilityRole="image" accessibilityLabel={SCHOOL.name} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#fff',
      borderWidth: Math.max(3, size * 0.045), borderColor: C.primary, alignItems: 'center', justifyContent: 'center',
      shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
      <Image source={require('@school/assets/icon.png')} style={{ width: size * 0.88, height: size * 0.88, borderRadius: size * 0.44 }} />
    </View>
  );
}
