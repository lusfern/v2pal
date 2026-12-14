export function formatRelativeTime(timestampSeconds?: number): string {
  if (!timestampSeconds) return '';
  const nowSeconds = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSeconds - timestampSeconds);

  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;

  const date = new Date(timestampSeconds * 1000);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatViewedTime(viewedAtMs?: number): string {
  if (!viewedAtMs) return '';
  const rel = formatRelativeTime(Math.floor(viewedAtMs / 1000));
  if (!rel) return '';
  if (rel === '刚刚') return '刚刚浏览';
  if (rel.includes('-')) return `浏览于 ${rel}`;
  return `${rel}浏览`;
}

export function formatUploadedTime(uploadedAtMs?: number): string {
  if (!uploadedAtMs) return '';
  const rel = formatRelativeTime(Math.floor(uploadedAtMs / 1000));
  if (!rel) return '';
  if (rel === '刚刚') return '刚刚上传';
  if (rel.includes('-')) return `上传于 ${rel}`;
  return `${rel}上传`;
}

export function formatDate(timestampSeconds?: number): string {
  if (!timestampSeconds) return '-';
  const date = new Date(timestampSeconds * 1000);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatCount(count: number): string {
  if (count >= 10000) return `${(count / 10000).toFixed(1)}w`;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

export function normalizeAvatarUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('//')) return `https:${url}`;
  return url;
}
