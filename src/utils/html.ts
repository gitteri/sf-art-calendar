const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  copy: '©',
  reg: '®'
};

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (match, name) => NAMED_ENTITIES[name.toLowerCase()] ?? match);
}

export function stripHtml(input: string | null | undefined): string {
  if (!input) return '';
  const text = input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(text)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .replace(/^ +| +$/gm, '')
    .trim();
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function formatSantaFeDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const y = parts.find(p => p.type === 'year')?.value || '0000';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  const d = parts.find(p => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function formatSantaFeDateTime(date: Date, time: string): string {
  return `${formatSantaFeDateKey(date)}T${time}`;
}

/**
 * Convert a local Santa Fe wall-clock string ("2026-12-18 17:00:00" or "2026-12-18T17:00:00")
 * into a proper UTC ISO timestamp, accounting for MST/MDT in America/Denver.
 */
export function santaFeLocalToIso(localDateTime: string): string {
  const normalized = localDateTime.trim().replace(' ', 'T').replace(/Z$/i, '');
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) {
    const parsed = new Date(localDateTime);
    return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
  }

  const [, y, mo, d, h = '00', mi = '00', s = '00'] = match;
  // Probe Denver offset at approximate UTC instant
  const approxUtc = new Date(Date.UTC(+y, +mo - 1, +d, +h + 7, +mi, +s));
  const tzPart = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver',
    timeZoneName: 'shortOffset'
  })
    .formatToParts(approxUtc)
    .find(p => p.type === 'timeZoneName')?.value;

  const offsetHoursMatch = tzPart?.match(/GMT([+-]\d+)/);
  const offsetHours = offsetHoursMatch ? parseInt(offsetHoursMatch[1], 10) : -7;
  const utcMs = Date.UTC(+y, +mo - 1, +d, +h - offsetHours, +mi, +s);
  return new Date(utcMs).toISOString();
}
