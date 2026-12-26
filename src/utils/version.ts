import versionData from '../../version.json';

export interface AppVersionManifest {
  version: string;
  versionCode: number;
  minSupportedVersion: string;
  channel: string;
  notes: string;
  updatedAt: string;
  webBundleUrl?: string;
  webBundleSha256?: string;
  apkVersionCode?: number;
  apkUrl?: string;
  apkSha256?: string;
  source?: 'local' | 'github' | 'manifest';
}

export const CURRENT_APP_VERSION: string = versionData.version;
export const CURRENT_APP_VERSION_CODE: number = Number(versionData.versionCode) || 1;
export const CURRENT_APP_CHANNEL: string = versionData.channel || 'Release';
export const CURRENT_APP_LABEL = `${CURRENT_APP_VERSION} ${CURRENT_APP_CHANNEL}`;

const ALLOWED_DOWNLOAD_HOSTS = new Set<string>([
  'github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

/**
 * Compares two semver-like strings ("1.6.0", "1.5.4 Release", "v1.6.1").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (raw: string): number[] => {
    const clean = String(raw || '')
      .trim()
      .replace(/^v/i, '')
      .split(/\s+/)[0];
    return clean
      .split('.')
      .slice(0, 4)
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      });
  };

  const pa = parse(a);
  const pb = parse(b);
  const maxLen = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < maxLen; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/**
 * Validates that an update download URL uses HTTPS and points to GitHub Releases
 * (or the active server origin). Blocks javascript:, data:, http:, and arbitrary hosts.
 */
export function isSafeUpdateUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_DOWNLOAD_HOSTS.has(host)) return true;
    if (typeof window !== 'undefined' && host === window.location.hostname.toLowerCase()) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isValidSha256(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-fA-F0-9]{64}$/.test(raw.trim());
}
