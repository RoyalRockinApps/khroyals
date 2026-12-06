/**
 * The + on a chat's message box: what it offers (photos and videos, a photo from the camera, a PDF, and anything the
 * chat adds, like Group Chat's poll, event and sign-up list), the files picked so far, and sending with them. A chat
 * passes `plus` to ChatComposer, shows `sheet`, and sends through `send` (which uploads first), then calls `clear`.
 *
 *   const attach = useChatAttach('board', boardId);
 *   <ChatComposer … {...attach.composer} />
 *   {attach.sheet}
 */
import { useState, type ReactNode } from 'react';
import { Alert, Platform } from 'react-native';
import { chatFilesOn, errorText, sendWithFiles, type Json } from '../api/connect';
import { MenuSheet, type MenuItem } from '../comms/MenuSheet';
import { PendingFiles } from './ChatFiles';
import { CHAT_FILES_MAX, type FileChatKind, type PendingFile } from './files';
import { pickChatFiles, type PickSource } from './pickChatFile';

export function useChatAttach(kind: FileChatKind, chatId: string | null | undefined, opts: {
  /** More on the + (Group Chat's poll, event and sign-up list), after the files. */
  extra?: MenuItem[];
  /** Whether this person may send files here (a group's attachFiles); everyone in the other chats may. */
  canAttach?: boolean;
  busy?: boolean;
} = {}) {
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [open, setOpen] = useState(false);
  const room = CHAT_FILES_MAX - pending.length;
  const filesOn = chatFilesOn() && !!chatId && opts.canAttach !== false;

  const pick = (source: PickSource) => {
    if (room <= 0) { Alert.alert('That’s plenty', `Send up to ${CHAT_FILES_MAX} photos, videos or files at a time.`); return; }
    pickChatFiles(source, room)
      .then((got) => { if (got.length) setPending((p) => [...p, ...got].slice(0, CHAT_FILES_MAX)); })
      .catch((e) => Alert.alert('Couldn’t add that', errorText(e)));
  };
  const items: MenuItem[] = [
    ...(filesOn ? [
      { icon: 'images-outline', label: 'Photo or video', run: () => pick('library') },
      ...(Platform.OS === 'web' ? [] : [{ icon: 'camera-outline', label: 'Take a photo', run: () => pick('camera') } as MenuItem]),
      { icon: 'document-text-outline', label: 'PDF', run: () => pick('pdf') },
    ] satisfies MenuItem[] : []),
    ...(opts.extra ?? []),
  ];
  const label = items.length ? `More: ${items.map((i) => i.label.toLowerCase()).join(', ')}` : undefined;

  const strip: ReactNode = pending.length
    ? <PendingFiles files={pending} busy={opts.busy} onRemove={(key) => setPending((p) => p.filter((f) => f.key !== key))} />
    : null;

  return {
    pending,
    /** Uploads the picked files into this chat, then sends with them (`files` is undefined without any). */
    send: <T,>(fn: (files: Json | undefined) => Promise<T>) => sendWithFiles(kind, chatId ?? '', pending, fn),
    clear: () => setPending([]),
    /** For ChatComposer: the +, the picked files above the box, and Send with files alone. */
    composer: {
      onMore: items.length ? () => setOpen(true) : undefined,
      moreLabel: label,
      attached: strip,
      ready: pending.length > 0,
    },
    sheet: open ? <MenuSheet items={items} onClose={() => setOpen(false)} /> : null,
  };
}
