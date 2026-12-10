import type { AttachmentKind, PromptAttachment } from './channels';
import type { ChatThread } from './workspaceStore';

export const MAX_ATTACHMENTS_PER_PROMPT = 5;
export const MAX_IMAGE_INPUT_BYTES = 15 * 1024 * 1024;
export const MAX_OTHER_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_PAYLOAD_BYTES = 18 * 1024 * 1024;

const EXT_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  ts: 'text/typescript',
  tsx: 'text/typescript',
  jsx: 'text/javascript',
  py: 'text/x-python',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_EXT_REGEX = /\.(mp4|webm|mov|m4v|mkv|avi)$/i;

export function inferMimeTypeFromName(filename: string, providedMime = ''): string {
  const cleanMime = (providedMime || '').trim().toLowerCase();
  if (cleanMime && cleanMime !== 'application/octet-stream') {
    return cleanMime;
  }
  const match = /\.([a-z0-9]+)$/i.exec(filename.trim());
  const ext = match ? match[1].toLowerCase() : '';
  return EXT_MIME_MAP[ext] || cleanMime || 'application/octet-stream';
}

export function classifyAttachmentKind(mimeType: string, filename: string): AttachmentKind {
  const lowerMime = (mimeType || '').toLowerCase();
  if (lowerMime.startsWith('image/') || IMAGE_EXT_REGEX.test(filename)) {
    return 'image';
  }
  if (lowerMime.startsWith('video/') || VIDEO_EXT_REGEX.test(filename)) {
    return 'video';
  }
  return 'file';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  if (!dataUrl) return 0;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const payloadLen = dataUrl.length - (commaIdx + 1);
  return Math.floor((payloadLen * 3) / 4);
}

export function validateCandidateFile(
  meta: { name: string; size: number; mimeType?: string },
  existingCount: number,
  existingPayloadBytes: number,
):
  | { ok: true; kind: AttachmentKind; mimeType: string }
  | { ok: false; error: string } {
  if (existingCount >= MAX_ATTACHMENTS_PER_PROMPT) {
    return {
      ok: false,
      error: `You can attach up to ${MAX_ATTACHMENTS_PER_PROMPT} files per message.`,
    };
  }
  const name = (meta.name || 'attachment').trim() || 'attachment';
  const mimeType = inferMimeTypeFromName(name, meta.mimeType || '');
  const kind = classifyAttachmentKind(mimeType, name);

  if (meta.size <= 0) {
    return { ok: false, error: `"${name}" is empty and cannot be attached.` };
  }

  const maxSingleBytes = kind === 'image' ? MAX_IMAGE_INPUT_BYTES : MAX_OTHER_FILE_BYTES;
  if (meta.size > maxSingleBytes) {
    return {
      ok: false,
      error: `"${name}" (${formatFileSize(meta.size)}) exceeds the ${formatFileSize(maxSingleBytes)} limit.`,
    };
  }

  const projectedExtra = kind === 'image' ? Math.min(meta.size, 900 * 1024) : meta.size;
  if (existingPayloadBytes + projectedExtra > MAX_TOTAL_PAYLOAD_BYTES) {
    return {
      ok: false,
      error: `Total attachments exceed the ${formatFileSize(MAX_TOTAL_PAYLOAD_BYTES)} per-message limit.`,
    };
  }

  return { ok: true, kind, mimeType };
}

export function compactChatsForStorage(
  chats: ChatThread[],
  maxChars = 3_200_000,
): ChatThread[] {
  const cloned: ChatThread[] = chats.map((chat) => ({
    ...chat,
    turns: chat.turns.map((turn) => ({
      ...turn,
      attachments: turn.attachments?.map((att) => ({ ...att })),
    })),
  }));

  const serializedLen = () => {
    try {
      return JSON.stringify(cloned).length;
    } catch {
      return Infinity;
    }
  };

  if (serializedLen() <= maxChars) {
    return cloned;
  }

  // Strip heavy attachment dataUrls from oldest turns first while keeping metadata
  for (let c = cloned.length - 1; c >= 0; c -= 1) {
    const turns = cloned[c].turns;
    for (let t = 0; t < turns.length; t += 1) {
      const atts = turns[t].attachments;
      if (!atts || atts.length === 0) continue;
      let changed = false;
      for (const att of atts) {
        if (att.dataUrl) {
          att.dataUrl = '';
          changed = true;
        }
      }
      if (changed && serializedLen() <= maxChars) {
        return cloned;
      }
    }
  }

  return cloned;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageFileIfNeeded(file: File, mimeType: string): Promise<{ dataUrl: string; mimeType: string }> {
  if (mimeType === 'image/svg+xml' || mimeType === 'image/gif' || file.size <= 380 * 1024) {
    const raw = await readBlobAsDataUrl(file);
    return { dataUrl: raw, mimeType };
  }

  try {
    const bmp = await createImageBitmap(file);
    const maxDim = 1440;
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      bmp.close?.();
      for (const [outType, q] of [
        ['image/webp', 0.86],
        ['image/webp', 0.72],
        ['image/jpeg', 0.75],
      ] as const) {
        const uri = canvas.toDataURL(outType, q);
        if (uri.startsWith(`data:${outType}`) && uri.length <= 950_000) {
          return { dataUrl: uri, mimeType: outType };
        }
      }
    } else {
      bmp.close?.();
    }
  } catch {
    // Fallback to raw DataURL if canvas decode fails
  }

  const raw = await readBlobAsDataUrl(file);
  return { dataUrl: raw, mimeType };
}

export async function fileToPromptAttachment(
  file: File,
  kind: AttachmentKind,
  mimeType: string,
): Promise<PromptAttachment> {
  const safeName =
    (file.name || '').trim() ||
    (kind === 'image' ? `pasted-image-${Date.now()}.png` : `attachment-${Date.now()}`);

  let finalDataUrl = '';
  let finalMime = mimeType;

  if (kind === 'image') {
    const compressed = await compressImageFileIfNeeded(file, mimeType);
    finalDataUrl = compressed.dataUrl;
    finalMime = compressed.mimeType;
  } else {
    finalDataUrl = await readBlobAsDataUrl(file);
  }

  return {
    id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: safeName,
    mimeType: finalMime,
    size: file.size,
    kind,
    dataUrl: finalDataUrl,
  };
}
