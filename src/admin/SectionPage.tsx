/**
 * The scrolling page of an Admin portal section (app/admin/[section].tsx). What a section passes as `top` (a search
 * box, filters, tabs) stays pinned under the header while the list scrolls, so nobody scrolls back up to search or
 * switch. `useScrollTop` lets a section jump back to the top (a new page of results, another tab). On iPhone the page
 * moves up out of the keyboard's way; dragging the list puts the keyboard away.
 */
import { createContext, useContext, useRef, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { C, s } from '../ui';

const ScrollTop = createContext<() => void>(() => {});
/** Scroll the section's page back to its top. */
export const useScrollTop = () => useContext(ScrollTop);

export function SectionPage({ top, children }: { top?: ReactNode; children: ReactNode }) {
  const ref = useRef<ScrollView>(null);
  const toTop = () => ref.current?.scrollTo({ y: 0, animated: Platform.OS !== 'web' });
  return (
    <ScrollTop.Provider value={toTop}>
      <ScrollView ref={ref} style={s.screen} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets stickyHeaderIndices={top ? [0] : undefined}>
        {top ? (
          <View style={{ backgroundColor: C.bg, borderBottomWidth: 1, borderBottomColor: C.line }}>
            <View style={[s.pad, { paddingBottom: 12 }]}>{top}</View>
          </View>
        ) : null}
        <View style={[s.pad, top ? { paddingTop: 12 } : null]}>{children}</View>
      </ScrollView>
    </ScrollTop.Provider>
  );
}
