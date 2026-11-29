/** Pure helpers for status-banner GIF validation and storage paths. */

export const STATUS_GIF_MAX_BYTES = 8 * 1024 * 1024;

export function isValidStatusGif(file: {
  type: string;
  size: number;
}): boolean {
  return file.type === 'image/gif' && file.size <= STATUS_GIF_MAX_BYTES;
}

export function sanitizeStatusGifName(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, '');
  const safe = base
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${safe || 'status'}.gif`;
}

function randomNonce(): string {
  return Math.random().toString(36).slice(2, 8);
}

export function buildStatusGifPath(
  fileName: string,
  now: number = Date.now(),
  nonce: string = randomNonce(),
): string {
  return `banners/${now}-${nonce}-${sanitizeStatusGifName(fileName)}`;
}
