/** The app's messages in a browser, where React Native's Alert.alert shows nothing (src/webMessage.ts, src/WebMessages.tsx). */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerMessage, currentMessage, dropWebMessages, onMessage, showMessage } from '../src/webMessage';

beforeEach(dropWebMessages);

test('messages wait their turn, and the same news is not shown twice while it waits', () => {
  let drawn = 0;
  const off = onMessage(() => { drawn++; });
  showMessage('Not sent', 'No connection.');
  showMessage('Not sent', 'No connection.');
  showMessage('All clear not given');
  assert.deepEqual([currentMessage()!.title, currentMessage()!.body, currentMessage()!.buttons.map((b) => b.text)], ['Not sent', 'No connection.', ['OK']]);
  answerMessage(currentMessage()!.id);
  assert.deepEqual([currentMessage()!.title, currentMessage()!.body], ['All clear not given', '']);
  answerMessage(currentMessage()!.id);
  assert.equal(currentMessage(), null);
  assert.equal(drawn, 4);
  off();
  showMessage('Not sent', 'No connection.');
  assert.ok(currentMessage(), 'once read, it can be said again');
});

test('a question runs only the button that was pressed, once', () => {
  const done: string[] = [];
  const ask = () => showMessage('Team photo', null, [{ text: 'Take a photo', onPress: () => done.push('take') }, { text: 'Choose', onPress: () => done.push('choose') },
    { text: 'Cancel', style: 'cancel', onPress: () => done.push('cancel') }]);
  ask();
  const m = currentMessage()!;
  answerMessage(m.id, m.buttons[1]);
  answerMessage(m.id, m.buttons[1]);
  assert.deepEqual(done, ['choose']);
  ask();
  answerMessage(currentMessage()!.id);
  assert.deepEqual(done, ['choose', 'cancel'], 'Escape is its Cancel');
  // Closed with nothing that means no: told it was dismissed, never taken for a yes.
  showMessage('Which?', '', [{ text: 'One', onPress: () => done.push('one') }, { text: 'Two', onPress: () => done.push('two') }], { onDismiss: () => done.push('closed') });
  answerMessage(currentMessage()!.id);
  assert.deepEqual(done, ['choose', 'cancel', 'closed']);
});

test('a button that says something more shows it next, and nothing waits for the next person', () => {
  showMessage('Delete event?', '', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => showMessage('Not allowed') }]);
  answerMessage(currentMessage()!.id, currentMessage()!.buttons[1]);
  assert.equal(currentMessage()!.title, 'Not allowed');
  dropWebMessages();
  assert.equal(currentMessage(), null);
  assert.match(readFileSync('src/accountCleanup.ts', 'utf8'), /const inMemory = \[[^\]]*\bdropWebMessages\b/);
});

test('it takes the place of Alert.alert in a browser only, for every screen', () => {
  assert.match(readFileSync('src/WebMessages.tsx', 'utf8'), /if \(Platform\.OS === 'web'\) Alert\.alert = showMessage;/);
  assert.match(readFileSync('app/_layout.tsx', 'utf8'), /<WebMessages \/>/);
});
