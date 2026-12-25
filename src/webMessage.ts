/**
 * The app's messages on the web. React Native's Alert.alert does nothing in a browser, so src/WebMessages.tsx puts
 * `showMessage` in its place and draws what's waiting here, one at a time, the way a phone does. No app imports, so
 * tests run it.
 */
export type MessageButton = { text?: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: (value?: any) => void };
export type Message = { id: number; title: string; body: string; buttons: MessageButton[]; onDismiss?: () => void };

let waiting: Message[] = [];
let ids = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Takes what Alert.alert takes. */
export function showMessage(title: string, body?: string | null, buttons?: MessageButton[] | null, options?: { onDismiss?: () => void } | null) {
  const m: Message = { id: ++ids, title: title ?? '', body: body ?? '', buttons: buttons?.length ? buttons : [{ text: 'OK' }], onDismiss: options?.onDismiss };
  // The same news again while it's still waiting to be read (something that failed twice) isn't shown twice.
  if (!buttons?.length && waiting.some((w) => w.title === m.title && w.body === m.body)) return;
  waiting = [...waiting, m];
  changed();
}

export const currentMessage = (): Message | null => waiting[0] ?? null;

/** A button was pressed; or, without one, the message was closed (Escape), which is its Cancel or its only button. */
export function answerMessage(id: number, button?: MessageButton) {
  const m = waiting.find((w) => w.id === id);
  if (!m) return;   // pressed twice
  waiting = waiting.filter((w) => w !== m);
  changed();
  const pressed = button ?? m.buttons.find((b) => b.style === 'cancel') ?? (m.buttons.length === 1 ? m.buttons[0] : undefined);
  if (pressed) pressed.onPress?.(); else m.onDismiss?.();
}

/** The account left this computer: what was meant for them goes (src/accountCleanup.ts). */
export function dropWebMessages() { if (waiting.length) { waiting = []; changed(); } }

export function onMessage(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
