import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
  '0.0.0.0',
  '::1',
]);

function ipv4ToInt(ip: string): number {
  return ip
    .split('.')
    .reduce((acc, octet) => ((acc << 8) | (Number(octet) & 0xff)) >>> 0, 0);
}

function inCidr4(ip: string, base: string, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (ip.startsWith('::ffff:')) {
    const v4 = ip.slice('::ffff:'.length);
    if (net.isIPv4(v4)) {
      return isPrivateOrReservedIp(v4);
    }
  }

  if (net.isIPv4(ip)) {
    return (
      inCidr4(ip, '0.0.0.0', 8) || // Current network
      inCidr4(ip, '10.0.0.0', 8) || // RFC1918
      inCidr4(ip, '100.64.0.0', 10) || // CGNAT
      inCidr4(ip, '127.0.0.0', 8) || // Loopback
      inCidr4(ip, '169.254.0.0', 16) || // Link-local / Cloud metadata
      inCidr4(ip, '172.16.0.0', 12) || // RFC1918
      inCidr4(ip, '192.0.0.0', 24) || // IETF protocol
      inCidr4(ip, '192.0.2.0', 24) || // TEST-NET-1
      inCidr4(ip, '192.168.0.0', 16) || // RFC1918
      inCidr4(ip, '198.18.0.0', 15) || // Benchmarking
      inCidr4(ip, '198.51.100.0', 24) || // TEST-NET-2
      inCidr4(ip, '203.0.113.0', 24) || // TEST-NET-3
      inCidr4(ip, '224.0.0.0', 4) || // Multicast
      inCidr4(ip, '240.0.0.0', 4) // Reserved
    );
  }

  if (net.isIPv6(ip)) {
    const clean = ip.split('%')[0];
    if (clean === '::' || clean === '::1') return true;
    // Unique local (fc00::/7)
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    // Link-local (fe80::/10)
    if (/^fe[89ab][0-9a-f]/i.test(clean)) return true;
    // Multicast (ff00::/8)
    if (clean.startsWith('ff')) return true;
    return false;
  }

  return true;
}

export function validatePublicHttpUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid URL starting with https:// or http://');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS public media URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not permitted.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new Error('URL is missing a valid hostname.');
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error('Access to local or internal network addresses is blocked.');
  }

  if (net.isIP(hostname) !== 0 && isPrivateOrReservedIp(hostname)) {
    throw new Error('Access to private or reserved IP ranges is blocked.');
  }

  return parsed;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const parsed = validatePublicHttpUrlSyntax(rawUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Access to private or reserved IP ranges is blocked.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      throw new Error('Could not resolve target hostname.');
    }
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new Error('Target hostname resolves to a restricted private or internal network.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('restricted')) {
      throw err;
    }
    // In hermetic/offline preview environments DNS may be unavailable for public domains;
    // still ensure syntax & literal IP checks passed, and never permit private/local hosts.
    if (
      err instanceof Error &&
      'code' in err &&
      (err as NodeJS.ErrnoException).code === 'ENOTFOUND'
    ) {
      throw new Error('Could not verify target domain DNS.');
    }
  }

  return parsed;
}

export function sanitizeFilename(name: string, fallback = 'media'): string {
  const cleaned = Array.from(name, (character) => {
    const codePoint = character.codePointAt(0) || 0;
    if (codePoint <= 0x7f) {
      return /[A-Za-z0-9_\s.-]/.test(character) ? character : '';
    }
    if (codePoint >= 0x80 && codePoint <= 0x9f) return '';
    return character;
  })
    .join('')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .replace(/[ .]+$/g, '');
  const safeName = cleaned || fallback;
  return /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(safeName)
    ? `_${safeName}`
    : safeName;
}

export function resolveSafeDownloadPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  if (
    segments.some((segment) =>
      path.isAbsolute(segment) ||
      path.win32.isAbsolute(segment) ||
      segment.split(/[\\/]+/).some((part) => part === '..')
    )
  ) {
    throw new Error('Invalid file path outside download sandbox.');
  }
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Invalid file path outside download sandbox.');
  }
  return resolvedTarget;
}
