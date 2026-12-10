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
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|avif|bmp|apng)(?:;[^,]*)?,[a-zA-Z0-9+/=_%.-]+$/i.test(trimmed)) {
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

const CODE_EXT_MAP: Record<string, { ext: string; mimeType: string; label: string }> = {
  html: { ext: 'html', mimeType: 'text/html;charset=utf-8', label: 'HTML' },
  htm: { ext: 'html', mimeType: 'text/html;charset=utf-8', label: 'HTML' },
  xhtml: { ext: 'html', mimeType: 'text/html;charset=utf-8', label: 'HTML' },
  svg: { ext: 'svg', mimeType: 'image/svg+xml;charset=utf-8', label: 'SVG' },
  jsx: { ext: 'jsx', mimeType: 'text/javascript;charset=utf-8', label: 'React JSX' },
  react: { ext: 'jsx', mimeType: 'text/javascript;charset=utf-8', label: 'React JSX' },
  tsx: { ext: 'tsx', mimeType: 'text/typescript;charset=utf-8', label: 'React TSX' },
  js: { ext: 'js', mimeType: 'text/javascript;charset=utf-8', label: 'JavaScript' },
  javascript: { ext: 'js', mimeType: 'text/javascript;charset=utf-8', label: 'JavaScript' },
  mjs: { ext: 'mjs', mimeType: 'text/javascript;charset=utf-8', label: 'JavaScript' },
  ts: { ext: 'ts', mimeType: 'text/typescript;charset=utf-8', label: 'TypeScript' },
  typescript: { ext: 'ts', mimeType: 'text/typescript;charset=utf-8', label: 'TypeScript' },
  css: { ext: 'css', mimeType: 'text/css;charset=utf-8', label: 'CSS' },
  scss: { ext: 'scss', mimeType: 'text/x-scss;charset=utf-8', label: 'SCSS' },
  json: { ext: 'json', mimeType: 'application/json;charset=utf-8', label: 'JSON' },
  py: { ext: 'py', mimeType: 'text/x-python;charset=utf-8', label: 'Python' },
  python: { ext: 'py', mimeType: 'text/x-python;charset=utf-8', label: 'Python' },
  sql: { ext: 'sql', mimeType: 'text/plain;charset=utf-8', label: 'SQL' },
  sh: { ext: 'sh', mimeType: 'text/x-shellscript;charset=utf-8', label: 'Shell' },
  bash: { ext: 'sh', mimeType: 'text/x-shellscript;charset=utf-8', label: 'Bash' },
  md: { ext: 'md', mimeType: 'text/markdown;charset=utf-8', label: 'Markdown' },
  markdown: { ext: 'md', mimeType: 'text/markdown;charset=utf-8', label: 'Markdown' },
  xml: { ext: 'xml', mimeType: 'application/xml;charset=utf-8', label: 'XML' },
  yaml: { ext: 'yaml', mimeType: 'text/yaml;charset=utf-8', label: 'YAML' },
  yml: { ext: 'yml', mimeType: 'text/yaml;charset=utf-8', label: 'YAML' },
  pine: { ext: 'pine', mimeType: 'text/plain;charset=utf-8', label: 'Pine Script' },
  pinescript: { ext: 'pine', mimeType: 'text/plain;charset=utf-8', label: 'Pine Script' },
  cpp: { ext: 'cpp', mimeType: 'text/plain;charset=utf-8', label: 'C++' },
  java: { ext: 'java', mimeType: 'text/plain;charset=utf-8', label: 'Java' },
  go: { ext: 'go', mimeType: 'text/plain;charset=utf-8', label: 'Go' },
  rs: { ext: 'rs', mimeType: 'text/plain;charset=utf-8', label: 'Rust' },
  rust: { ext: 'rs', mimeType: 'text/plain;charset=utf-8', label: 'Rust' },
  txt: { ext: 'txt', mimeType: 'text/plain;charset=utf-8', label: 'Text' },
  text: { ext: 'txt', mimeType: 'text/plain;charset=utf-8', label: 'Text' },
  plaintext: { ext: 'txt', mimeType: 'text/plain;charset=utf-8', label: 'Text' },
};

export function getCodeFileMeta(
  language: string,
  code = '',
): { ext: string; filename: string; mimeType: string; label: string } {
  let lang = language.trim().toLowerCase();
  const sample = code.trim();
  const lowerSample = sample.toLowerCase();

  if (!lang || lang === 'text' || lang === 'code' || lang === 'plaintext') {
    if (
      lowerSample.includes('<!doctype html') ||
      lowerSample.includes('<html') ||
      (lowerSample.includes('<body') && lowerSample.includes('</body>'))
    ) {
      lang = 'html';
    } else if (lowerSample.startsWith('<svg') && lowerSample.includes('</svg>')) {
      lang = 'svg';
    } else if (
      /(?:import\s+.*from\s+['"]react['"]|export\s+default\s+function)/.test(sample) &&
      /<[A-Za-z][^>]*>/.test(sample)
    ) {
      lang = /:\s*(?:string|number|boolean|React\.)|interface\s+\w+/.test(sample) ? 'tsx' : 'jsx';
    }
  }

  const entry = CODE_EXT_MAP[lang];
  if (entry) {
    const filename =
      entry.ext === 'html'
        ? 'index.html'
        : entry.ext === 'svg'
          ? 'graphic.svg'
          : entry.ext === 'jsx'
            ? 'App.jsx'
            : entry.ext === 'tsx'
              ? 'App.tsx'
              : entry.ext === 'css'
                ? 'styles.css'
                : `code.${entry.ext}`;
    return { ...entry, filename };
  }

  const safeExt = /^[a-z0-9]{1,8}$/.test(lang) ? lang : 'txt';
  return {
    ext: safeExt,
    filename: `code.${safeExt}`,
    mimeType: 'text/plain;charset=utf-8',
    label: lang ? lang.toUpperCase() : 'CODE',
  };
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

export function isPreviewableReactCode(language: string, code: string): boolean {
  const lang = language.trim().toLowerCase();
  const sample = code.trim();
  if (!sample) return false;
  if (lang === 'jsx' || lang === 'tsx' || lang === 'react') {
    return (
      /<[A-Za-z][A-Za-z0-9.]*[\s/>]/.test(sample) &&
      (/(?:function|const|class|export)\s+[A-Z]/.test(sample) ||
        /return\s*\(\s*</.test(sample) ||
        /=>\s*\(?\s*</.test(sample))
    );
  }
  return false;
}

export function buildHtmlPreviewSrcDoc(
  language: string,
  code: string,
  extraCss = '',
  extraJs = '',
): string {
  const trimmed = code.trim();
  const lower = trimmed.toLowerCase();

  if (language.toLowerCase() === 'svg' || lower.startsWith('<svg')) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>html,body{margin:0;padding:16px;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#ffffff;box-sizing:border-box;}svg{width:100%;max-width:100%;max-height:90vh;height:auto;}</style></head><body>${trimmed}</body></html>`;
  }

  let doc = trimmed;
  if (!lower.includes('<!doctype') && !lower.includes('<html')) {
    doc = `<!DOCTYPE html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head><body>${trimmed}</body></html>`;
  }

  if (extraCss && !doc.includes(extraCss.slice(0, 40))) {
    const styleTag = `<style>\n${extraCss}\n</style>`;
    doc = doc.includes('</head>')
      ? doc.replace('</head>', `${styleTag}\n</head>`)
      : `${styleTag}\n${doc}`;
  }

  if (extraJs && !doc.includes(extraJs.slice(0, 40))) {
    const scriptTag = `<script>\n${extraJs}\n</script>`;
    doc = doc.includes('</body>')
      ? doc.replace('</body>', `${scriptTag}\n</body>`)
      : `${doc}\n${scriptTag}`;
  }

  return doc;
}

export function buildReactPreviewSrcDoc(code: string, extraCss = ''): string {
  const safeCodeLiteral = JSON.stringify(code);
  const safeCss = extraCss ? `<style>\n${extraCss}\n</style>` : '';
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
  <script src="https://cdn.tailwindcss.com"></script>
  ${safeCss}
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; color: #0f172a; }
    #preview-error { padding: 16px; color: #991b1b; background: #fef2f2; border: 1px solid #fecaca; margin: 16px; border-radius: 8px; font-size: 13px; white-space: pre-wrap; }
  </style>
</head>
<body>
  <div id="root"></div>
  <div id="preview-error" style="display:none"></div>
  <script>
    (function() {
      var errEl = document.getElementById('preview-error');
      function showErr(msg) {
        errEl.style.display = 'block';
        errEl.textContent = msg;
      }
      if (!window.React || !window.ReactDOM || !window.Babel) {
        showErr('React live preview requires network access to load React/Babel scripts, or use Download to open the file locally.');
        return;
      }
      var raw = ${safeCodeLiteral};
      var cleaned = raw
        .replace(/^\\s*import\\s+[^;\\n]+;?\\s*$/gm, '')
        .replace(/export\\s+default\\s+function\\s+([A-Za-z0-9_]+)/g, 'window.__KaalDefault = $1; function $1')
        .replace(/export\\s+default\\s+([A-Za-z0-9_]+)\\s*;?/g, 'window.__KaalDefault = $1;')
        .replace(/export\\s+(?:const|let|var|function|class)\\s+/g, function(m) { return m.replace('export ', ''); });
      try {
        var compiled = window.Babel.transform(cleaned, {
          presets: ['react', 'typescript'],
          filename: 'App.tsx'
        }).code;
        var wrapper = new Function(
          'React',
          'useState',
          'useEffect',
          'useMemo',
          'useRef',
          'useCallback',
          compiled + '\\nreturn window.__KaalDefault || (typeof App !== "undefined" ? App : null);'
        );
        var Comp = wrapper(
          window.React,
          window.React.useState,
          window.React.useEffect,
          window.React.useMemo,
          window.React.useRef,
          window.React.useCallback
        );
        if (typeof Comp !== 'function') {
          showErr('Could not find a default React component export (e.g. export default function App()). Use Show Code or Download.');
          return;
        }
        var root = window.ReactDOM.createRoot(document.getElementById('root'));
        root.render(window.React.createElement(Comp));
      } catch (err) {
        showErr('Preview error: ' + (err && err.message ? err.message : String(err)));
      }
    })();
  </script>
</body>
</html>`;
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

    // Fenced code blocks (supports ``` and ````+)
    const fenceStart = /^(`{3,})([a-zA-Z0-9_-]*)(?:\s+.*)?$/.exec(line);
    if (fenceStart) {
      const fenceMarker = fenceStart[1];
      const language = (fenceStart[2] || 'text').toLowerCase();
      const closingFenceRegex = new RegExp(`^\`{${fenceMarker.length},}\\s*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closingFenceRegex.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && closingFenceRegex.test(lines[i].trim())) {
        i += 1;
      }
      // Remove duplicate bare language label paragraph immediately preceding this block (e.g. from code card headers)
      const prevBlock = blocks[blocks.length - 1];
      if (
        prevBlock &&
        prevBlock.type === 'paragraph' &&
        prevBlock.segments.length === 1 &&
        prevBlock.segments[0].type === 'text'
      ) {
        const prevText = prevBlock.segments[0].value.trim().toLowerCase();
        const inferredMeta = getCodeFileMeta(language, codeLines.join('\n'));
        if (
          prevText === language ||
          prevText === inferredMeta.ext ||
          prevText === inferredMeta.label.toLowerCase()
        ) {
          blocks.pop();
        }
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
