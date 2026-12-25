import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Tabs, router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useUnreadCount } from '../../src/comms/unread';
import { loadMessages, useNewConversations } from '../../src/comms/messages';
import { setHomeButton, watchHomeButton } from '../../src/homeShield';
import { headerDate } from '../../src/info/today';
import { edgeLayout } from '../../src/ScreenEdge';
import { SCHOOL } from '../../src/school';
import { BAR, GlowTabButton, GoldRing, HomeGlow, TAB_ACTIVE, TAB_INACTIVE, TabBarBackdrop, tabIcon } from '../../src/tabBar';
import { registerTourTarget } from '../../src/tour/tour';
import { TourSpot } from '../../src/tour/TourSpot';
import { C, FONT_STYLE } from '../../src/ui';

const BUTTON = 66;   // the shield button's diameter
const RING = 4;      // its gold ring
const RAISE = 34;    // how far it stands above the bar, so "Home" lines up with the other tabs' labels

/**
 * The raised school shield in a gold ring in the middle of the tab bar, labeled "Home"; opens the Apps page. It glows
 * while the page is open. It registers itself so the welcome screen's shield can fly into it after sign-in
 * (src/homeShield.ts).
 */
function AppsTabButton({ onPress, 'aria-selected': selected }: { onPress?: (e: any) => void; 'aria-selected'?: boolean }) {
  const on = !!selected;
  const button = useRef<View>(null);
  const [hidden, setHidden] = useState(false);   // the welcome screen's shield is flying in to take its place
  useEffect(() => { setHomeButton(button); return () => setHomeButton(null); }, []);
  useEffect(() => registerTourTarget('home', button), []);   // the app tour points at it too
  useEffect(() => watchHomeButton(setHidden), []);
  return (
    <View style={hs.appsSlot}>
      <View ref={button} collapsable={false} style={[hs.appsButton, hidden && { opacity: 0 }]}>
        <HomeGlow on={on} size={BUTTON} />
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Home" accessibilityState={{ selected: on }}
          hitSlop={{ bottom: 16 }}
          style={({ pressed }) => [hs.apps, pressed && { transform: [{ scale: 0.94 }] }]}>
          <GoldRing size={BUTTON} />
          <View style={hs.face}>
            <Image source={require('@school/assets/icon.png')} fadeDuration={0} style={hs.shield} />
          </View>
        </Pressable>
        <Text accessible={false} allowFontScaling={false} style={[hs.homeLabel, { color: on ? TAB_ACTIVE : TAB_INACTIVE }]}>Home</Text>
      </View>
    </View>
  );
}

/** Round chat button in the top bar, beside the bell; opens Messages. A red count shows how many conversations have something new. */
function MessagesButton() {
  const fresh = useNewConversations();
  return (
    <TourSpot id="messages" style={{ marginRight: 10 }}>
      <Pressable onPress={() => router.push('/messages')} hitSlop={8}
        accessibilityRole="button" accessibilityLabel={fresh ? `Messages, ${fresh} with new messages` : 'Messages'}
        style={({ pressed }) => [hs.bell, pressed && { opacity: 0.6 }]}>
        <Ionicons name={fresh ? 'chatbubbles' : 'chatbubbles-outline'} size={20} color="#fff" />
        {fresh > 0 && (
          <View style={hs.badge} pointerEvents="none">
            <Text style={hs.badgeText} accessible={false} allowFontScaling={false}>{fresh > 9 ? '9+' : fresh}</Text>
          </View>
        )}
      </Pressable>
    </TourSpot>
  );
}

/** Round bell in the top bar; opens the signed-in person's notifications. A red count shows how many are new. */
function NotificationsButton() {
  const unread = useUnreadCount();
  return (
    // Its right margin is on the tour spot, so the tour's ring fits the round button.
    <TourSpot id="bell" style={{ marginRight: 16 }}>
      <Pressable onPress={() => router.push('/notifications')} hitSlop={8}
        accessibilityRole="button" accessibilityLabel={unread ? `Notifications, ${unread} new` : 'Notifications'}
        style={({ pressed }) => [hs.bell, pressed && { opacity: 0.6 }]}>
        <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={20} color="#fff" />
        {unread > 0 && (
          <View style={hs.badge} pointerEvents="none">
            <Text style={hs.badgeText} accessible={false} allowFontScaling={false}>{unread > 9 ? '9+' : unread}</Text>
          </View>
        )}
      </Pressable>
    </TourSpot>
  );
}

/** The tab bar's dark background with its gold line (src/tabBar.tsx); the app tour measures it to point at each tab. */
const TabBarBackground = () => (
  <TourSpot id="tabbar" style={StyleSheet.absoluteFill}><TabBarBackdrop /></TourSpot>
);

/** The top bar's right side: Messages, then the bell. */
const HeaderButtons = () => (
  <View style={{ flexDirection: 'row', alignItems: 'center' }}><MessagesButton /><NotificationsButton /></View>
);

export default function TabsLayout() {
  // Back from a chat, a thread or a question: what's new in Messages may have changed.
  useFocusEffect(useCallback(() => { loadMessages(); }, []));
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: C.primary }, headerTintColor: '#fff', headerTitleStyle: { ...FONT_STYLE.title, fontSize: 20 },
      headerTitleAlign: 'left',
      headerTitleAllowFontScaling: false,   // the bar's height is fixed; the phone's own bar titles stay put too
      headerRight: () => <HeaderButtons />,
      tabBarActiveTintColor: TAB_ACTIVE, tabBarInactiveTintColor: TAB_INACTIVE,
      tabBarLabelStyle: { fontWeight: '600', letterSpacing: 0.2 },
      tabBarStyle: { backgroundColor: BAR.bottom, borderTopWidth: 0 },
      tabBarBackground: TabBarBackground,
      // Every tab but Home glows while it's open.
      tabBarButton: (props) => <GlowTabButton {...props} />,
      // The page color around the centered content column on iPads and tablets.
      sceneStyle: { backgroundColor: C.bg },
    }}
      // The red edge line runs down the sides of each tab, down to the tab bar's gold line.
      screenLayout={edgeLayout({ bottom: false })}>
      {/* Today's date; the Info screen keeps it current. */}
      <Tabs.Screen name="index" options={{ title: 'Planner', headerTitle: headerDate(), tabBarIcon: tabIcon('planner') }} />
      {/* Connect: the school's groups (Share moved to My profile → Share the app). */}
      <Tabs.Screen name="groups" options={{ title: 'Connect', headerTitle: SCHOOL.connectName, tabBarIcon: tabIcon('connect') }} />
      <Tabs.Screen name="apps" options={{ title: 'Apps', headerTitle: SCHOOL.tagline, tabBarButton: (props) => <AppsTabButton {...props} /> }} />
      {/* Bulletin boards (once Connect; the route stays /connect, where sign-in links go). */}
      <Tabs.Screen name="connect" options={{ title: 'Boards', headerTitle: 'Bulletin Boards', tabBarIcon: tabIcon('boards') }} />
      {/* My profile: photo, name, notifications, About the school (the website pages), Sign out. */}
      <Tabs.Screen name="profile" options={{ title: 'Profile', headerTitle: 'My profile', tabBarIcon: tabIcon('profile') }} />
    </Tabs>
  );
}

const hs = StyleSheet.create({
  appsSlot: { flex: 1, alignItems: 'center' },
  appsButton: { width: BUTTON, height: BUTTON, marginTop: -RAISE },
  apps: {
    width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 6,
  },
  face: {
    width: BUTTON - RING * 2, height: BUTTON - RING * 2, borderRadius: BUTTON / 2 - RING, backgroundColor: '#fff',
    alignItems: 'center', justifyContent: 'center',
  },
  shield: { width: BUTTON - RING * 2 - 2, height: BUTTON - RING * 2 - 2, borderRadius: BUTTON / 2 - RING - 1 },
  homeLabel: { position: 'absolute', top: BUTTON + 1, left: -24, right: -24, textAlign: 'center', fontSize: 10, fontWeight: '600', letterSpacing: 0.2 },
  bell: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)',
  },
  badge: {
    position: 'absolute', top: -3, right: -5, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.danger, borderWidth: 1.5, borderColor: C.primary,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800', lineHeight: 13 },
});
