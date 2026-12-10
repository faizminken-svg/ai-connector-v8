import { assertPublicUrlSafe } from './ssrf.ts';

export interface UrlProbeReport {
  reachable: boolean;
  iframeAllowed: boolean;
  httpStatus?: number;
  title?: string;
  note: string;
}

const MAX_PROBE_BODY_BYTES = 128 * 1024;
const MAX_REDIRECTS = 3;

export function checkIframeAllowed(headers: Headers): boolean {
  const xfo = (headers.get('x-frame-options') || '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) {
    return false;
  }
  const csp = (headers.get('content-security-policy') || '').toLowerCase();
  if (csp.includes('frame-ancestors')) {
    const match = /frame-ancestors\s+([^;]+)/i.exec(csp);
    if (match) {
      const tokens = match[1].trim().split(/\s+/).filter(Boolean);
      const allowsAny = tokens.some((tok) => tok === '*' || tok === 'https:');
      if (!allowsAny) {
        return false;
      }
    }
  }
  return true;
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      text += decoder.decode(chunk, { stream: true });
      total += chunk.byteLength;
      if (total >= maxBytes) break;
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
  }
  return text;
}

export async function probeUrlFrameSupport(
  rawUrl: string,
): Promise<UrlProbeReport> {
  let currentUrl = await assertPublicUrlSafe(rawUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      res = await fetch(currentUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9',
          'User-Agent': 'PromptBridge-Verifier/1.0',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop === MAX_REDIRECTS) {
          break;
        }
        const resolved = new URL(location, currentUrl).toString();
        currentUrl = await assertPublicUrlSafe(resolved);
        continue;
      }
      break;
    }

    if (!res) {
      throw new Error('No response received.');
    }

    const iframeAllowed = checkIframeAllowed(res.headers);
    const body = await readBoundedText(res, MAX_PROBE_BODY_BYTES);
    const titleMatch = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(body);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : undefined;

    if (!iframeAllowed) {
      return {
        reachable: true,
        iframeAllowed: false,
        httpStatus: res.status,
        title,
        note: 'This site blocks website iframes. Use the Browser Connector extension to send prompts and receive its real answers here.',
      };
    }

    return {
      reachable: res.status < 500,
      iframeAllowed: true,
      httpStatus: res.status,
      title,
      note: 'Reachable and allows embedded iframe view or Browser Connector automation.',
    };
  } catch (err) {
    return {
      reachable: false,
      iframeAllowed: false,
      note:
        err instanceof Error
          ? `Reachability check note: ${err.message}`
          : 'Could not verify site headers.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
