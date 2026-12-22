/**
 * One of the Admin portal's sections, opened from its dashboard (/admin): /admin/people (`?filter=pending` starts
 * on Needs approval), /admin/whitelist, /admin/students, /admin/classes, /admin/resets, /admin/activity, /admin/usage. Behind the authenticator code
 * (MfaGate) and the section's permission, like the dashboard. /admin/admins (the old Admins & roles) opens People & access
 * on its Admin roles tab.
 */
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import type { PeopleFilter } from '../../src/api/connect';
import { ClassesPanel } from '../../src/admin/ClassesPanel';
import { MfaResetsPanel } from '../../src/admin/MfaResetsPanel';
import { ActivitySection, PEOPLE_FILTERS, PeopleSection, SECTIONS } from '../../src/admin/sections';
import { SectionPage } from '../../src/admin/SectionPage';
import { StudentsPanel } from '../../src/admin/StudentsPanel';
import { UsageSection } from '../../src/admin/UsageSection';
import { WhitelistPanel } from '../../src/admin/WhitelistPanel';
import { MfaGate } from '../../src/comms/MfaGate';
import { Card, P, s } from '../../src/ui';

export default function AdminSection() {
  const { section, filter } = useLocalSearchParams<{ section: string; filter?: string }>();
  const oldAdmins = section === 'admins';
  const def = SECTIONS.find((x) => x.key === (oldAdmins ? 'people' : section));
  const start = PEOPLE_FILTERS.find((f) => f === filter) as PeopleFilter | undefined;
  const box = (text: string) => <View style={[s.screen, s.pad]}><Card><P muted>{text}</P></Card></View>;
  return (
    <>
      <Stack.Screen options={{ title: def?.title ?? 'Admin portal' }} />
      <MfaGate>{(access) => (!def ? box('There’s no such page in the Admin portal.')
        : !access.permissions.includes(def.perm) ? box(`${def.title} is for admins with that permission.`)
        : (
          // People & access lays out its own page, with a pinned search and tabs on top.
          def.key === 'people' ? <PeopleSection access={access} filter={start} tab={oldAdmins ? 'roles' : undefined} />
            : (
              <SectionPage>
                {def.key === 'whitelist' && <WhitelistPanel />}
                {def.key === 'students' && <StudentsPanel />}
                {def.key === 'classes' && <ClassesPanel />}
                {def.key === 'resets' && <MfaResetsPanel />}
                {def.key === 'activity' && <ActivitySection />}
                {def.key === 'usage' && <UsageSection />}
              </SectionPage>
            )
        ))}</MfaGate>
    </>
  );
}
