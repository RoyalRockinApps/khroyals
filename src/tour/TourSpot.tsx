import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTourTarget } from './tour';

/** Marks what's inside as the app tour's target `id` (src/tour/steps.ts): the tour measures this view to point at it. */
export function TourSpot({ id, style, children }: { id: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const ref = useTourTarget(id);
  return <View ref={ref} collapsable={false} style={style}>{children}</View>;
}
