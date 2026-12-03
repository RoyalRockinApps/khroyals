/**
 * Note to a teacher moved into Ask the Teacher: a parent writes to their children's teachers there, in a conversation
 * with each teacher about that child (the Folder's + → Message a teacher). Old links land there.
 */
import { Redirect } from 'expo-router';

export default function ToTeacher() {
  return <Redirect href={{ pathname: '/teachers', params: { show: 'children' } }} />;
}
