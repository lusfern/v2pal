export interface NodeOption {
  name: string;
  title: string;
}

export interface StoredDraft {
  title?: string;
  content?: string;
  node?: Partial<NodeOption>;
  images?: string[];
}

export interface ParsedDraft {
  title: string;
  content: string;
  node: NodeOption | null;
  images: string[];
}

export interface DraftUploadedImage {
  id: string;
  url: string;
  previewUri: string;
}

export const MAX_RECENT_NODES = 12;

export const QUICK_NODES: NodeOption[] = [
  { name: 'qna', title: '问与答' },
  { name: 'share', title: '分享发现' },
  { name: 'programmer', title: '程序员' },
  { name: 'apple', title: 'Apple' },
  { name: 'create', title: '分享创造' },
  { name: 'jobs', title: '酷工作' },
  { name: 'life', title: '生活' },
];

export function parseRecentNodes(raw: string | null): NodeOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: NodeOption[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as Partial<NodeOption>;
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      if (!name) continue;
      const lower = name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      const title =
        typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim()
          : name;
      list.push({ name, title });
      if (list.length >= MAX_RECENT_NODES) break;
    }
    return list;
  } catch {
    return [];
  }
}

export function normalizeDraftNode(node?: Partial<NodeOption> | null): NodeOption | null {
  const name = typeof node?.name === 'string' ? node.name.trim() : '';
  if (!name) return null;
  const title = typeof node?.title === 'string' && node.title.trim() ? node.title.trim() : name;
  return { name, title };
}

export function sanitizeDraftImageUrls(rawUrls?: readonly unknown[]): string[] {
  if (!Array.isArray(rawUrls)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawUrls) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!/^https?:\/\//i.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function draftUrlsToUploadedImages(urls: readonly string[]): DraftUploadedImage[] {
  return urls.map((url, index) => ({
    id: `draft_img_${index}_${url}`,
    url,
    previewUri: url,
  }));
}

export function serializeDraft(
  title: string,
  content: string,
  node: NodeOption | null,
  imageUrls: readonly string[] = [],
): string {
  const cleanImages = sanitizeDraftImageUrls(imageUrls);
  if (title.trim().length === 0 && content.trim().length === 0 && cleanImages.length === 0) {
    return '';
  }
  const normalizedNode = normalizeDraftNode(node);
  const payload: StoredDraft = {
    title,
    content,
    ...(normalizedNode ? { node: normalizedNode } : {}),
    ...(cleanImages.length > 0 ? { images: cleanImages } : {}),
  };
  return JSON.stringify(payload);
}

export function parseStoredDraft(raw: string | null): ParsedDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as StoredDraft;
    const savedTitle = typeof candidate.title === 'string' ? candidate.title : '';
    const savedContent = typeof candidate.content === 'string' ? candidate.content : '';
    const savedImages = sanitizeDraftImageUrls(candidate.images);
    if (
      savedTitle.trim().length === 0 &&
      savedContent.trim().length === 0 &&
      savedImages.length === 0
    ) {
      return null;
    }
    return {
      title: savedTitle,
      content: savedContent,
      node: normalizeDraftNode(candidate.node),
      images: savedImages,
    };
  } catch {
    return null;
  }
}
