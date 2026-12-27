// Reduce a User-Agent string to coarse families. The full string is never stored.

export interface UaSummary {
  readonly browser: string;
  readonly os: string;
  readonly device: 'mobile' | 'tablet' | 'desktop' | 'bot';
}

const firstMatch = (ua: string, table: readonly (readonly [RegExp, string])[]): string =>
  table.find(([re]) => re.test(ua))?.[1] ?? 'Other';

const BROWSERS = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox\/|FxiOS/, 'Firefox'],
  [/Chrome\/|CriOS/, 'Chrome'],
  [/Safari\//, 'Safari'],
] as const;

const OSES = [
  [/Windows/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
] as const;

export const summariseUa = (ua: string | undefined): UaSummary => {
  const s = ua ?? '';
  const device = /bot|crawl|spider|headless/i.test(s)
    ? 'bot'
    : /iPad|Tablet/.test(s)
      ? 'tablet'
      : /Mobi|iPhone|Android/.test(s)
        ? 'mobile'
        : 'desktop';
  return { browser: firstMatch(s, BROWSERS), os: firstMatch(s, OSES), device };
};
