/**
 * Photos, videos and PDFs sent in a chat (the + on the message box): what's kept with a message, the limits, and how a
 * message of files alone reads. The bucket ('chat-files', migration 103) takes the same types and size
 * (tests/chat-files.test.ts compares), and app.chat_files_label words a message of files alone the same way.
 */

/** Which chat a file was sent in: the first folder of its path. */
export type FileChatKind = 'group' | 'board' | 'team' | 'volunteer' | 'teacher' | 'parents';
export type ChatFileKind = 'image' | 'video' | 'pdf';
/** A file kept with a message. */
export type ChatFile = {
  kind: ChatFileKind; path: string; name: string;
  width?: number; height?: number; size?: number; duration?: number;
};

/** A file picked to send, before it's uploaded (src/chat/pickChatFile.ts). `preview` shows a photo in the message box. */
export type PendingFile = {
  key: string; kind: ChatFileKind; mimeType: ChatFileMime; name: string; body: ArrayBuffer | Blob; size: number;
  width?: number; height?: number; duration?: number; preview?: string;
};

export const CHAT_FILES_BUCKET = 'chat-files';
/** The types the bucket takes, and the extension each is saved with. */
export const CHAT_FILE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
} as const;
export type ChatFileMime = keyof typeof CHAT_FILE_TYPES;
export const CHAT_FILE_MAX_MB = 50;
/** Files on one message. */
export const CHAT_FILES_MAX = 6;
/** The longest video someone can pick (the phone trims or refuses longer ones). */
export const VIDEO_MAX_SECONDS = 120;

const KINDS: ChatFileKind[] = ['image', 'video', 'pdf'];
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** A message's files from the database, leaving out anything that isn't one (older posts kept links another way). */
export function asChatFiles(raw: unknown): ChatFile[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((f): ChatFile[] => {
    if (!f || typeof f !== 'object') return [];
    const o = f as Record<string, unknown>;
    if (!KINDS.includes(o.kind as ChatFileKind) || typeof o.path !== 'string') return [];
    const out: ChatFile = {
      kind: o.kind as ChatFileKind, path: o.path, name: typeof o.name === 'string' && o.name ? o.name : defaultName(o.kind as ChatFileKind),
    };
    for (const k of ['width', 'height', 'size', 'duration'] as const) { const v = num(o[k]); if (v) out[k] = v; }
    return [out];
  });
}

export const defaultName = (kind: ChatFileKind) => (kind === 'image' ? 'Photo' : kind === 'video' ? 'Video' : 'PDF');

/** Where an upload goes: "<kind>/<chat id>/<uploader>/<file>", the uploader's own folder in that chat. */
export function chatFilePath(kind: FileChatKind, chatId: string, uploader: string, file: string): string {
  return `${kind}/${chatId}/${uploader}/${file}`;
}

/** What a message of files alone says: "📷 Photo", "🎬 2 videos", "📄 Rubric.pdf", "📎 3 files" (null for none). */
export function filesLabel(files: Pick<ChatFile, 'kind' | 'name'>[]): string | null {
  if (!files.length) return null;
  const n = files.length;
  if (files.every((f) => f.kind === 'image')) return `📷 ${n === 1 ? 'Photo' : `${n} photos`}`;
  if (files.every((f) => f.kind === 'video')) return `🎬 ${n === 1 ? 'Video' : `${n} videos`}`;
  if (n === 1 && files[0].kind === 'pdf') return `📄 ${files[0].name || 'PDF'}`;
  return `📎 ${n} files`;
}

/** A preview line for a message: its words, or what its files are (empty for neither, like an event with no details). */
export const previewText = (body: string, files: Pick<ChatFile, 'kind' | 'name'>[] = []) =>
  body.trim() || filesLabel(files) || '';

/** "1:05" for a video's length. */
export function durationLabel(seconds?: number): string | null {
  if (!seconds) return null;
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
