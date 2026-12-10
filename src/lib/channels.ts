export type ChannelMode = 'browser-bridge' | 'embedded-frame';

export type ChannelProvider =
  | 'chatgpt'
  | 'claude'
  | 'meta'
  | 'gemini'
  | 'perplexity'
  | 'grok'
  | 'deepseek'
  | 'custom';

export interface AiChannel {
  id: string;
  name: string;
  url: string;
  hostname: string;
  provider: ChannelProvider;
  mode: ChannelMode;
  enabled: boolean;
  addedAt: number;
  notes?: string;
}

export interface ChannelResponse {
  channelId: string;
  channelName: string;
  url: string;
  provider: ChannelProvider;
  mode: ChannelMode;
  status: 'waiting-portal' | 'streaming' | 'success' | 'error';
  stage?: 'queued' | 'thinking' | 'streaming' | 'confirmed' | 'error';
  answer: string;
  statusNote?: string;
  errorMessage?: string;
  latencyMs: number;
}

export type AttachmentKind = 'image' | 'video' | 'file';

export interface PromptAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: AttachmentKind;
  dataUrl: string;
}

export interface PromptRun {
  id: string;
  prompt: string;
  attachments?: PromptAttachment[];
  createdAt: number;
  results: ChannelResponse[];
}

export interface UrlValidationResult {
  ok: true;
  url: string;
  hostname: string;
}

export interface UrlValidationError {
  ok: false;
  error: string;
}

const DISALLOWED_SCHEMES = [
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'ftp:',
  'mailto:',
  'tel:',
];

export function isPrivateOrReservedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::' ||
    lower === '::1' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if (a > 255 || b > 255 || c > 255 || d > 255) {
      return true;
    }
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  if (
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('ff') ||
    lower.startsWith('::ffff:') ||
    lower.startsWith('0:0:0:0:0:ffff:')
  ) {
    return true;
  }

  return false;
}

export function normalizeAndValidateUrl(
  rawInput: string,
): UrlValidationResult | UrlValidationError {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a website URL.' };
  }

  const lower = trimmed.toLowerCase();
  for (const badScheme of DISALLOWED_SCHEMES) {
    if (lower.startsWith(badScheme)) {
      return {
        ok: false,
        error: `Unsupported URL scheme (${badScheme}). Use an http:// or https:// URL.`,
      };
    }
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      error: 'Enter a valid URL such as https://chatgpt.com or https://www.meta.ai.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Only http:// and https:// URLs are supported.',
    };
  }

  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return {
      ok: false,
      error: 'Enter a full domain URL (e.g. https://www.meta.ai).',
    };
  }

  if (isPrivateOrReservedHost(parsed.hostname)) {
    return {
      ok: false,
      error: 'Localhost and private network addresses cannot be connected.',
    };
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname: parsed.hostname.toLowerCase(),
  };
}

export function normalizeChannelCompareKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'chat.openai.com') host = 'chatgpt.com';
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${host}${path}${parsed.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export interface DetectedProfile {
  name: string;
  provider: ChannelProvider;
  mode: ChannelMode;
  notes: string;
}

export function detectChannelProfile(rawUrl: string): DetectedProfile {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      name: 'Custom AI Site',
      provider: 'custom',
      mode: 'browser-bridge',
      notes: 'Connected via Browser Connector or direct site tab.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  if (host === 'chatgpt.com' || host === 'chat.openai.com' || host.endsWith('.openai.com')) {
    return {
      name: 'ChatGPT',
      provider: 'chatgpt',
      mode: 'browser-bridge',
      notes: 'Connects to your real ChatGPT web tab via Browser Connector.',
    };
  }

  if (host === 'claude.ai' || host.endsWith('.anthropic.com') || host === 'anthropic.com') {
    return {
      name: 'Claude AI',
      provider: 'claude',
      mode: 'browser-bridge',
      notes: 'Connects to your real Claude AI web tab via Browser Connector.',
    };
  }

  if (host === 'meta.ai' || host.endsWith('.meta.ai')) {
    return {
      name: 'Meta AI',
      provider: 'meta',
      mode: 'browser-bridge',
      notes: 'Connects to your real Meta AI web tab via Browser Connector.',
    };
  }

  if (host === 'gemini.google.com' || host === 'aistudio.google.com') {
    return {
      name: 'Gemini',
      provider: 'gemini',
      mode: 'browser-bridge',
      notes: 'Connects to your real Gemini web tab via Browser Connector.',
    };
  }

  if (host === 'perplexity.ai' || host.endsWith('.perplexity.ai')) {
    return {
      name: 'Perplexity',
      provider: 'perplexity',
      mode: 'browser-bridge',
      notes: 'Connects to your real Perplexity web tab via Browser Connector.',
    };
  }

  if (host === 'grok.com' || host === 'x.ai' || host.endsWith('.x.ai')) {
    return {
      name: 'Grok',
      provider: 'grok',
      mode: 'browser-bridge',
      notes: 'Connects to your real Grok web tab via Browser Connector.',
    };
  }

  if (host === 'chat.deepseek.com' || host === 'deepseek.com' || host.endsWith('.deepseek.com')) {
    return {
      name: 'DeepSeek',
      provider: 'deepseek',
      mode: 'browser-bridge',
      notes: 'Connects to your real DeepSeek web tab via Browser Connector.',
    };
  }

  const parts = host.split('.');
  const cleanHostLabel =
    parts.length >= 3 && (parts[0] === 'chat' || parts[0] === 'app' || parts[0] === 'ai')
      ? parts[1]
      : parts[0] || host;
  const titleName =
    cleanHostLabel.charAt(0).toUpperCase() + cleanHostLabel.slice(1);

  return {
    name: titleName,
    provider: 'custom',
    mode: 'browser-bridge',
    notes: 'Connects via Browser Connector or Embedded Frame mode.',
  };
}

export interface ParsedUrlEntry {
  url: string;
  name?: string;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoteChar: '"' | "'" | null = null;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoteChar) {
      if (ch === quoteChar) {
        if (line[i + 1] === quoteChar) {
          current += quoteChar;
          i += 1;
        } else {
          quoteChar = null;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quoteChar = ch;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

const DOMAIN_LIKE_REGEX = /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i;

export function parseUploadedUrlsText(content: string): {
  entries: ParsedUrlEntry[];
  skipped: number;
} {
  const trimmed = content.trim();
  if (!trimmed) {
    return { entries: [], skipped: 0 };
  }

  const seen = new Set<string>();
  const entries: ParsedUrlEntry[] = [];
  let skipped = 0;

  const tryAdd = (rawUrl: string, customName?: string) => {
    const res = normalizeAndValidateUrl(rawUrl);
    if (!res.ok) {
      skipped += 1;
      return;
    }
    const dedupeKey = normalizeChannelCompareKey(res.url);
    if (seen.has(dedupeKey)) {
      return;
    }
    seen.add(dedupeKey);
    entries.push({
      url: res.url,
      name: customName?.trim() || undefined,
    });
  };

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            'urls' in parsed &&
            Array.isArray((parsed as { urls: unknown }).urls)
          ? (parsed as { urls: unknown[] }).urls
          : parsed && typeof parsed === 'object' && 'url' in parsed
            ? [parsed]
            : [];

      for (const item of list) {
        if (typeof item === 'string') {
          tryAdd(item);
        } else if (
          item &&
          typeof item === 'object' &&
          'url' in item &&
          typeof (item as { url: unknown }).url === 'string'
        ) {
          const maybeName =
            'name' in item && typeof (item as { name: unknown }).name === 'string'
              ? (item as { name: string }).name
              : undefined;
          tryAdd((item as { url: string }).url, maybeName);
        } else {
          skipped += 1;
        }
      }
      return { entries, skipped };
    } catch {
      // Fall through to line/CSV parsing
    }
  }

  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine || cleanLine.startsWith('#')) {
      continue;
    }

    const cells = splitCsvLine(cleanLine);
    // Prefer explicit http(s):// column first so names like "Dr.Ai" aren't mistaken for URLs
    let urlCellIndex = cells.findIndex((cell) => /^https?:\/\//i.test(cell));
    if (urlCellIndex === -1) {
      urlCellIndex = cells.findIndex((cell) => DOMAIN_LIKE_REGEX.test(cell));
    }

    if (urlCellIndex !== -1) {
      const possibleName =
        urlCellIndex > 0 && cells[0] && !/^https?:\/\//i.test(cells[0])
          ? cells[0]
          : undefined;
      tryAdd(cells[urlCellIndex], possibleName);
    } else {
      const tokens = cleanLine.split(/\s+/);
      let foundAny = false;
      for (const token of tokens) {
        if (/^https?:\/\//i.test(token) || DOMAIN_LIKE_REGEX.test(token)) {
          tryAdd(token);
          foundAny = true;
        }
      }
      if (!foundAny) {
        skipped += 1;
      }
    }
  }

  return { entries, skipped };
}

export const QUICK_PRESETS: Array<{ name: string; url: string }> = [
  { name: 'ChatGPT', url: 'https://chatgpt.com' },
  { name: 'Claude AI', url: 'https://claude.ai' },
  { name: 'Meta AI', url: 'https://www.meta.ai' },
  { name: 'Gemini', url: 'https://gemini.google.com' },
  { name: 'Perplexity', url: 'https://www.perplexity.ai' },
  { name: 'Grok', url: 'https://grok.com' },
  { name: 'DeepSeek', url: 'https://chat.deepseek.com' },
];

export function createChannelFromUrl(
  rawUrl: string,
  customName?: string,
  overrideMode?: ChannelMode,
): { ok: true; channel: AiChannel } | { ok: false; error: string } {
  const validated = normalizeAndValidateUrl(rawUrl);
  if (!validated.ok) {
    return validated;
  }
  const detected = detectChannelProfile(validated.url);
  const id = `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  return {
    ok: true,
    channel: {
      id,
      name: customName?.trim() || detected.name,
      url: validated.url,
      hostname: validated.hostname,
      provider: detected.provider,
      mode: overrideMode ?? detected.mode,
      enabled: true,
      addedAt: Date.now(),
      notes: detected.notes,
    },
  };
}

export const DEFAULT_CHANNELS: AiChannel[] = [
  {
    id: 'ch_default_meta',
    name: 'Meta AI',
    url: 'https://www.meta.ai/',
    hostname: 'www.meta.ai',
    provider: 'meta',
    mode: 'browser-bridge',
    enabled: true,
    addedAt: 1700000001000,
    notes: 'Connects to your real Meta AI web tab via Browser Connector.',
  },
  {
    id: 'ch_default_chatgpt',
    name: 'ChatGPT',
    url: 'https://chatgpt.com/',
    hostname: 'chatgpt.com',
    provider: 'chatgpt',
    mode: 'browser-bridge',
    enabled: true,
    addedAt: 1700000002000,
    notes: 'Connects to your real ChatGPT web tab via Browser Connector.',
  },
  {
    id: 'ch_default_claude',
    name: 'Claude AI',
    url: 'https://claude.ai/',
    hostname: 'claude.ai',
    provider: 'claude',
    mode: 'browser-bridge',
    enabled: true,
    addedAt: 1700000003000,
    notes: 'Connects to your real Claude AI web tab via Browser Connector.',
  },
  {
    id: 'ch_default_gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/',
    hostname: 'gemini.google.com',
    provider: 'gemini',
    mode: 'browser-bridge',
    enabled: true,
    addedAt: 1700000004000,
    notes: 'Connects to your real Gemini web tab via Browser Connector.',
  },
];

export const SAMPLE_PROMPTS: string[] = [
  'Explain how small businesses can save 5 hours a week using automation.',
  'Compare Python vs TypeScript for backend projects in 4 concise points.',
  'Mujhe ek simple 7-day fitness aur diet routine suggest karein.',
];
