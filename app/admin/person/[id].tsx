/**
 * One person on People & access (/admin/person/<id>), opened from the People list. Behind the authenticator code
 * (MfaGate) and people.view, like the rest of the Admin portal.
 */
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { PersonPage } from '../../../src/admin/PersonPage';
import { MfaGate } from '../../../src/comms/MfaGate';
import { Card, P, s } from '../../../src/ui';

export default function AdminPerson() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: 'Person' }} />
      <MfaGate>{(access) => !access.permissions.includes('people.view')
        ? <View style={[s.screen, s.pad]}><Card><P muted>People is for admins with that permission.</P></Card></View>
        : <PersonPage key={id} id={id} access={access} />}</MfaGate>
    </>
  );
}
