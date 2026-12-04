export function redactMediaUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();
    const pathSegments = url.pathname.split('/').filter(Boolean);
    let safePath = '/';

    if (hostname === 'youtu.be') {
      safePath = pathSegments.length
        ? `/${pathSegments.map((segment) => `[REDACTED:${segment.length}]`).join('/')}`
        : '/';
    } else if (
      (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) &&
      url.pathname === '/watch'
    ) {
      safePath = '/watch';
    } else if (
      (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) &&
      ['embed', 'live', 'shorts'].includes(pathSegments[0] || '') &&
      pathSegments[1]
    ) {
      safePath = `/${pathSegments[0]}/[REDACTED:${pathSegments[1].length}]`;
    } else if (url.pathname !== '/') {
      safePath = `/[PATH REDACTED:${url.pathname.length} chars]`;
    }

    const querySummary = url.search
      ? `?[QUERY REDACTED:${url.search.length} chars/${[...url.searchParams].length} params]`
      : '';
    const fragmentSummary = url.hash
      ? `#[FRAGMENT REDACTED:${url.hash.length - 1} chars]`
      : '';

    return `${url.protocol}//${url.host}${safePath}${querySummary}${fragmentSummary}`;
  } catch {
    return `[INVALID URL REDACTED:${rawUrl.length} chars]`;
  }
}

export function getMediaUrlLogFields(rawUrl: string): {
  urlLength: number;
  redactedUrl: string;
} {
  return {
    urlLength: rawUrl.length,
    redactedUrl: redactMediaUrl(rawUrl),
  };
}

export function redactArgv(argv: readonly string[], urlArgIndex: number): string[] {
  let redactNextCookieArg = false;
  return argv.map((arg, index) => {
    if (redactNextCookieArg) {
      redactNextCookieArg = false;
      return '[COOKIES PATH REDACTED]';
    }
    if (arg === '--cookies' || arg === '--cookies-from-browser') {
      redactNextCookieArg = true;
      return arg;
    }
    if (arg.startsWith('--cookies=')) {
      return '--cookies=[COOKIES PATH REDACTED]';
    }
    if (arg.startsWith('--cookies-from-browser=')) {
      return '--cookies-from-browser=[COOKIES SOURCE REDACTED]';
    }
    return index === urlArgIndex ? redactMediaUrl(arg) : arg;
  });
}
