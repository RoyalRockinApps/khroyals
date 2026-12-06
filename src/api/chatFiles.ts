/**
 * Photos, videos and PDFs in chats: internal API implementation. Screens import the connect facade. Picked files go up
 * into the sender's own folder of the chat ("<kind>/<chat id>/<sender>/<file>", the private 'chat-files' bucket), then
 * the message is sent with them; the database checks each was uploaded there (app.chat_files) and only lets the chat's
 * people read them. Demo builds have no server to hold files, so the + offers none there (`chatFilesOn`).
 */
import { live, run, sb } from './client';
import type { Json } from './database.types';
import { current } from './session';
import { CHAT_FILE_TYPES, CHAT_FILES_BUCKET, chatFilePath, type ChatFile, type FileChatKind, type PendingFile } from '../chat/files';

/** Whether this build can send files (the school server holds them). */
export const chatFilesOn = () => live;

const asJson = (files: ChatFile[]) => files as unknown as Json;

/**
 * Uploads the picked files into the sender's folder of the chat, then sends the message with them. A send that fails
 * leaves no files behind. Without files it just sends.
 */
export async function sendWithFiles<T>(kind: FileChatKind, chatId: string, pending: PendingFile[],
  send: (files: Json | undefined) => Promise<T>): Promise<T> {
  if (!pending.length) return send(undefined);
  if (!live) throw new Error('Photos and files need the school server; this build is running on demo data.');
  const me = current?.id;
  if (!me) throw new Error('Sign in first.');
  const batch = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const uploaded: string[] = [];
  try {
    const files: ChatFile[] = [];
    for (const [i, f] of pending.entries()) {
      const path = chatFilePath(kind, chatId, me, `${batch}-${i + 1}.${CHAT_FILE_TYPES[f.mimeType]}`);
      await run(sb().storage.from(CHAT_FILES_BUCKET).upload(path, f.body, { contentType: f.mimeType }));
      uploaded.push(path);
      files.push({ kind: f.kind, path, name: f.name, width: f.width, height: f.height, size: f.size,
        duration: f.duration ? Math.round(f.duration * 10) / 10 : undefined });
    }
    return await send(asJson(files));
  } catch (e) {
    if (uploaded.length) await sb().storage.from(CHAT_FILES_BUCKET).remove(uploaded).catch(() => {});
    throw e;
  }
}

/** One-hour links to chat files, by path (the database only signs the ones this person may read). */
export async function chatFileUrls(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length || !live) return {};
  const { data, error } = await sb().storage.from(CHAT_FILES_BUCKET).createSignedUrls(paths, 3600);
  if (error || !data) throw new Error("Couldn't open the photos and files.");
  return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path as string, d.signedUrl as string]));
}
