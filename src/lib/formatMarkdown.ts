export type InlineSegment =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: number; segments: InlineSegment[] }
  | { type: 'paragraph'; segments: InlineSegment[] }
  | { type: 'ul'; items: InlineSegment[][] }
  | { type: 'ol'; items: InlineSegment[][] }
  | { type: 'blockquote'; lines: InlineSegment[][] }
  | { type: 'table'; headers: InlineSegment[][]; rows: InlineSegment[][][] }
  | { type: 'codeblock'; language: string; code: string }
  | { type: 'image'; alt: string; src: string }
  | { type: 'video'; title: string; src: string }
  | { type: 'audio'; title: string; src: string }
  | { type: 'file'; filename: string; src: string }
  | { type: 'hr' };

export function isSafeHttpUrl(src: string): boolean {
  const trimmed = src.trim();
  return /^https?:\/\/[^\s]+$/i.test(trimmed);
}

export function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (isSafeHttpUrl(trimmed)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;[^,]*)?,[a-zA-Z0-9+/=_%.-]+$/i.test(trimmed)) {
    return true;
  }
  return false;
}

export function isSafeMediaSrc(src: string, kind: 'video' | 'audio'): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (isSafeHttpUrl(trimmed)) return true;
  const pattern =
    kind === 'video'
      ? /^data:video\/[a-z0-9.+-]+(?:;[^,]*)?,[a-zA-Z0-9+/=_%.-]+$/i
      : /^data:audio\/[a-z0-9.+-]+(?:;[^,]*)?,[a-zA-Z0-9+/=_%.-]+$/i;
  return pattern.test(trimmed);
}

export function isSafeFileSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (isSafeHttpUrl(trimmed)) return true;
  if (/^data:(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)/i.test(trimmed)) {
    return false;
  }
  return /^data:[a-z0-9.+/-]+(?:;[^,]*)?,[a-zA-Z0-9+/=_%.-]+$/i.test(trimmed);
}

export function parseInlineSegments(input: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*[^*\s][^*]*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        value: input.slice(lastIndex, match.index),
      });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      segments.push({ type: 'bold', value: token.slice(2, -2) });
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      segments.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
      if (linkMatch && isSafeHttpUrl(linkMatch[2])) {
        segments.push({ type: 'link', label: linkMatch[1], href: linkMatch[2] });
      } else {
        segments.push({ type: 'text', value: token });
      }
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      segments.push({ type: 'italic', value: token.slice(1, -1) });
    } else {
      segments.push({ type: 'text', value: token });
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', value: input.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: input }];
}

export function isPreviewableHtmlCode(language: string, code: string): boolean {
  const lang = language.trim().toLowerCase();
  const sample = code.trim().toLowerCase();
  if (!sample) return false;
  if (lang === 'html' || lang === 'htm' || lang === 'svg' || lang === 'xhtml') {
    return /<[a-z][\s\S]*>/i.test(sample);
  }
  return (
    sample.includes('<!doctype html') ||
    sample.includes('<html') ||
    (sample.includes('<body') && sample.includes('</body>')) ||
    (sample.includes('<svg') && sample.includes('</svg>')) ||
    (sample.includes('<style') && sample.includes('</style>') && /<(div|main|section|h1|button|form)\b/i.test(sample))
  );
}

const IMAGE_LINE_REGEX = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const INLINE_IMAGE_REGEX = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const VIDEO_LINE_REGEX = /^::video\[([^\]]*)\]\(([^)\s]+)\)\s*$/;
const AUDIO_LINE_REGEX = /^::audio\[([^\]]*)\]\(([^)\s]+)\)\s*$/;
const FILE_LINE_REGEX = /^::file\[([^\]]*)\]\(([^)\s]+)\)\s*$/;
const TABLE_SEP_REGEX = /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let idx = 0; idx < trimmed.length; idx += 1) {
    if (trimmed[idx] === '\\' && trimmed[idx + 1] === '|') {
      current += '|';
      idx += 1;
    } else if (trimmed[idx] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[idx];
    }
  }
  cells.push(current.trim());
  return cells;
}

function pushParagraphWithInlineImages(text: string, blocks: MarkdownBlock[]): void {
  INLINE_IMAGE_REGEX.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let foundImage = false;

  while ((match = INLINE_IMAGE_REGEX.exec(text)) !== null) {
    const src = match[2];
    if (!isSafeImageSrc(src)) continue;
    foundImage = true;
    const before = text.slice(lastIndex, match.index).trim();
    if (before) {
      blocks.push({
        type: 'paragraph',
        segments: parseInlineSegments(before),
      });
    }
    blocks.push({
      type: 'image',
      alt: match[1].trim() || 'Generated image',
      src,
    });
    lastIndex = INLINE_IMAGE_REGEX.lastIndex;
  }

  if (!foundImage) {
    blocks.push({
      type: 'paragraph',
      segments: parseInlineSegments(text),
    });
    return;
  }

  const after = text.slice(lastIndex).trim();
  if (after) {
    blocks.push({
      type: 'paragraph',
      segments: parseInlineSegments(after),
    });
  }
}

function isVideoBlockLine(line: string): boolean {
  const m = VIDEO_LINE_REGEX.exec(line);
  return Boolean(m && isSafeMediaSrc(m[2], 'video'));
}

function isAudioBlockLine(line: string): boolean {
  const m = AUDIO_LINE_REGEX.exec(line);
  return Boolean(m && isSafeMediaSrc(m[2], 'audio'));
}

function isFileBlockLine(line: string): boolean {
  const m = FILE_LINE_REGEX.exec(line);
  return Boolean(m && isSafeFileSrc(m[2]));
}

function isImageBlockLine(line: string): boolean {
  const m = IMAGE_LINE_REGEX.exec(line);
  return Boolean(m && isSafeImageSrc(m[2]));
}

export function parseMarkdownBlocks(rawText: string): MarkdownBlock[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) {
      i += 1;
      continue;
    }

    // Video block (::video[title](src))
    const videoMatch = VIDEO_LINE_REGEX.exec(line);
    if (videoMatch && isSafeMediaSrc(videoMatch[2], 'video')) {
      blocks.push({
        type: 'video',
        title: videoMatch[1].trim() || 'AI Generated Video',
        src: videoMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Audio block (::audio[title](src))
    const audioMatch = AUDIO_LINE_REGEX.exec(line);
    if (audioMatch && isSafeMediaSrc(audioMatch[2], 'audio')) {
      blocks.push({
        type: 'audio',
        title: audioMatch[1].trim() || 'AI Audio Clip',
        src: audioMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // File attachment block (::file[filename](src))
    const fileMatch = FILE_LINE_REGEX.exec(line);
    if (fileMatch && isSafeFileSrc(fileMatch[2])) {
      blocks.push({
        type: 'file',
        filename: fileMatch[1].trim() || 'ai-file',
        src: fileMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Standalone Markdown image (![alt](url))
    const imageMatch = IMAGE_LINE_REGEX.exec(line);
    if (imageMatch && isSafeImageSrc(imageMatch[2])) {
      blocks.push({
        type: 'image',
        alt: imageMatch[1].trim() || 'Generated image',
        src: imageMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Fenced code blocks
    const fenceStart = /^```([a-zA-Z0-9_-]*)(?:\s+.*)?$/.exec(line);
    if (fenceStart) {
      const language = (fenceStart[1] || 'text').toLowerCase();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && /^```\s*$/.test(lines[i].trim())) {
        i += 1;
      }
      blocks.push({
        type: 'codeblock',
        language,
        code: codeLines.join('\n'),
      });
      continue;
    }

    // Raw unfenced HTML or SVG document
    if (/^<!doctype\s+html|^<html[\s>]|^<svg[\s>]/i.test(line)) {
      const isSvg = /^<svg[\s>]/i.test(line);
      const endTagRegex = isSvg ? /<\/svg>/i : /<\/html>/i;
      const htmlLines: string[] = [rawLine];
      i += 1;
      if (!endTagRegex.test(line)) {
        while (i < lines.length) {
          htmlLines.push(lines[i]);
          if (endTagRegex.test(lines[i])) {
            i += 1;
            break;
          }
          i += 1;
        }
      }
      blocks.push({
        type: 'codeblock',
        language: isSvg ? 'svg' : 'html',
        code: htmlLines.join('\n'),
      });
      continue;
    }

    // Markdown table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      TABLE_SEP_REGEX.test(lines[i + 1].trim())
    ) {
      const headerCells = splitTableRow(line);
      const rows: InlineSegment[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        const rowCells = splitTableRow(lines[i].trim());
        while (rowCells.length < headerCells.length) rowCells.push('');
        rows.push(rowCells.slice(0, headerCells.length).map(parseInlineSegments));
        i += 1;
      }
      blocks.push({
        type: 'table',
        headers: headerCells.map(parseInlineSegments),
        rows,
      });
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        segments: parseInlineSegments(headingMatch[2]),
      });
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: InlineSegment[][] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        const quoteText = lines[i].trim().replace(/^>\s?/, '');
        if (quoteText) {
          quoteLines.push(parseInlineSegments(quoteText));
        }
        i += 1;
      }
      if (quoteLines.length > 0) {
        blocks.push({ type: 'blockquote', lines: quoteLines });
      }
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: InlineSegment[][] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^[-*]\s+/, '');
        items.push(parseInlineSegments(itemText));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: InlineSegment[][] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const itemText = lines[i].trim().replace(/^\d+\.\s+/, '');
        items.push(parseInlineSegments(itemText));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paragraphLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const nextLine = lines[i].trim();
      if (
        nextLine === '' ||
        isVideoBlockLine(nextLine) ||
        isAudioBlockLine(nextLine) ||
        isFileBlockLine(nextLine) ||
        isImageBlockLine(nextLine) ||
        /^```/.test(nextLine) ||
        /^<!doctype\s+html|^<html[\s>]|^<svg[\s>]/i.test(nextLine) ||
        /^(-{3,}|\*{3,})$/.test(nextLine) ||
        /^(#{1,6})\s+(.+)$/.test(nextLine) ||
        /^>\s?/.test(nextLine) ||
        /^[-*]\s+/.test(nextLine) ||
        /^\d+\.\s+/.test(nextLine) ||
        (nextLine.includes('|') &&
          i + 1 < lines.length &&
          TABLE_SEP_REGEX.test(lines[i + 1].trim()))
      ) {
        break;
      }
      paragraphLines.push(nextLine);
      i += 1;
    }
    pushParagraphWithInlineImages(paragraphLines.join(' '), blocks);
  }

  return blocks;
}
