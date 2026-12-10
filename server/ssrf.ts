import dns from 'node:dns/promises';
import net from 'node:net';

function expandIpv6Groups(ip: string): number[] | null {
  const zoneIdx = ip.indexOf('%');
  const clean = (zoneIdx !== -1 ? ip.slice(0, zoneIdx) : ip).toLowerCase();

  const parts = clean.split('::');
  if (parts.length > 2) return null;

  const parseSegmentList = (segStr: string): number[] | null => {
    if (!segStr) return [];
    const tokens = segStr.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || net.isIP(tok) !== 4) return null;
        const octets = tok.split('.').map(Number);
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (parts.length === 1) {
    const groups = parseSegmentList(parts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const head = parseSegmentList(parts[0]);
  const tail = parseSegmentList(parts[1]);
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isPrivateIpv4Parts(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zoneIdx = normalized.indexOf('%');
  const bare = zoneIdx !== -1 ? normalized.slice(0, zoneIdx) : normalized;

  const version = net.isIP(bare);
  if (version === 4) {
    const parts = bare.split('.').map((n) => Number(n));
    if (parts.length !== 4) return true;
    return isPrivateIpv4Parts(parts[0], parts[1], parts[2], parts[3]);
  }

  if (version === 6) {
    const groups = expandIpv6Groups(bare);
    if (!groups) return true;

    const allZeroExceptLast = groups.slice(0, 7).every((g) => g === 0);
    // :: (unspecified) and ::1 (loopback)
    if (allZeroExceptLast && (groups[7] === 0 || groups[7] === 1)) {
      return true;
    }

    // IPv4-mapped IPv6 (::ffff:0:0/96) and IPv4-compatible IPv6 (::0:0/96)
    const isV4Mapped =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0);
    if (isV4Mapped) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      const d = groups[7] & 0xff;
      return isPrivateIpv4Parts(a, b, c, d);
    }

    const first = groups[0];
    // Discard-only 100::/64
    if (first === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
      return true;
    }
    // Documentation 2001:db8::/32
    if (first === 0x2001 && groups[1] === 0x0db8) {
      return true;
    }
    // Unique local fc00::/7 (fc00..fdff)
    if ((first & 0xfe00) === 0xfc00) {
      return true;
    }
    // Link-local fe80::/10 (fe80..febf)
    if ((first & 0xffc0) === 0xfe80) {
      return true;
    }
    // Multicast ff00::/8
    if ((first & 0xff00) === 0xff00) {
      return true;
    }

    return false;
  }

  return true;
}

export async function assertPublicUrlSafe(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are permitted.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or internal hostnames are not permitted.');
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateIp(host)) {
      throw new Error('Private or loopback IP addresses are not permitted.');
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve hostname: ${host}`);
  }

  if (!records || records.length === 0) {
    throw new Error(`No DNS records found for hostname: ${host}`);
  }

  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Target domain resolves to a restricted network address.');
    }
  }

  return parsed;
}
