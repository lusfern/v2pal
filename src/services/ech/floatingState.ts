import type { EchNode } from './request';

export type FloatingEdge = 'left' | 'right';
export type FloatingPillSize = 'small' | 'medium' | 'large';

export interface FloatingPillMetrics {
  diameter: number;
  iconSize: number;
  dotSize: number;
  dotOffset: number;
  spinnerScale: number;
}

export const DEFAULT_FLOATING_SIZE: FloatingPillSize = 'medium';

export const FLOATING_PILL_METRICS: Record<FloatingPillSize, FloatingPillMetrics> = {
  small: { diameter: 30, iconSize: 15, dotSize: 6, dotOffset: 4, spinnerScale: 0.72 },
  medium: { diameter: 38, iconSize: 19, dotSize: 7, dotOffset: 6, spinnerScale: 0.82 },
  large: { diameter: 46, iconSize: 23, dotSize: 8, dotOffset: 7, spinnerScale: 0.92 },
};

export function parseFloatingSize(raw: string | null | undefined): FloatingPillSize {
  if (raw === 'small' || raw === 'medium' || raw === 'large') {
    return raw;
  }
  return DEFAULT_FLOATING_SIZE;
}

export interface FloatingInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface FloatingBounds {
  leftX: number;
  rightX: number;
  minY: number;
  maxY: number;
}

export interface FloatingAnchor {
  edge: FloatingEdge;
  /** Vertical position normalized within [0, 1] between minY and maxY. */
  yRatio: number;
}

export const DEFAULT_FLOATING_ANCHOR: FloatingAnchor = {
  edge: 'right',
  yRatio: 0.72,
};

export function serializeFloatingAnchor(anchor: FloatingAnchor): string {
  return JSON.stringify({
    edge: anchor.edge,
    yRatio: clamp(anchor.yRatio, 0, 1),
  });
}

export function parseFloatingAnchor(raw: string | null | undefined): FloatingAnchor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FloatingAnchor> | null;
    if (!parsed || (parsed.edge !== 'left' && parsed.edge !== 'right')) return null;
    if (typeof parsed.yRatio !== 'number' || !Number.isFinite(parsed.yRatio)) return null;
    return {
      edge: parsed.edge,
      yRatio: clamp(parsed.yRatio, 0, 1),
    };
  } catch {
    return null;
  }
}

export const HIDDEN_ECH_FLOATING_PATHS = ['/image-viewer', '/photo-editor'] as const;

export const MODAL_ECH_FLOATING_PATHS = [
  '/settings/ech',
  '/onboarding',
  '/create-topic',
  '/append-topic',
  '/imgur-config',
  '/icloud',
  '/notification-settings',
  '/node-widget-config',
  '/app-icon',
  '/legal',
  '/web-signin',
  '/edit-tabs',
] as const;

export function shouldHideEchFloatingForPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return HIDDEN_ECH_FLOATING_PATHS.some(
    (hidden) => normalized === hidden || normalized.startsWith(`${hidden}/`),
  );
}

export function isModalPathForEchFloating(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return MODAL_ECH_FLOATING_PATHS.some(
    (modalPath) => normalized === modalPath || normalized.startsWith(`${modalPath}/`),
  );
}

export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

export function computeFloatingSnapBounds(params: {
  width: number;
  height: number;
  insets: FloatingInsets;
  pillWidth: number;
  pillHeight: number;
  edgeMargin?: number;
  verticalMargin?: number;
}): FloatingBounds {
  const edgeMargin = params.edgeMargin ?? 10;
  const verticalMargin = params.verticalMargin ?? 12;

  const leftX = params.insets.left + edgeMargin;
  const rightX = Math.max(leftX, params.width - params.insets.right - edgeMargin - params.pillWidth);
  const minY = params.insets.top + verticalMargin;
  const maxY = Math.max(
    minY,
    params.height - params.insets.bottom - verticalMargin - params.pillHeight,
  );

  return { leftX, rightX, minY, maxY };
}

export function resolveFloatingPosition(
  anchor: FloatingAnchor,
  bounds: FloatingBounds,
): { x: number; y: number } {
  const ratio = clamp(anchor.yRatio, 0, 1);
  const x = anchor.edge === 'left' ? bounds.leftX : bounds.rightX;
  const y = bounds.minY + (bounds.maxY - bounds.minY) * ratio;
  return { x, y };
}

export function computeFloatingSnapTarget(params: {
  currentX: number;
  currentY: number;
  velocityX: number;
  bounds: FloatingBounds;
}): { x: number; y: number; anchor: FloatingAnchor } {
  const { currentX, currentY, velocityX, bounds } = params;
  const midX = (bounds.leftX + bounds.rightX) / 2;
  const projectedX = currentX + velocityX * 0.08;
  const edge: FloatingEdge = projectedX <= midX ? 'left' : 'right';
  const x = edge === 'left' ? bounds.leftX : bounds.rightX;
  const y = clamp(currentY, bounds.minY, bounds.maxY);
  const spanY = bounds.maxY - bounds.minY;
  const yRatio = spanY > 0 ? clamp((y - bounds.minY) / spanY, 0, 1) : 0;

  return { x, y, anchor: { edge, yRatio } };
}

export function computeFloatingMenuPlacement(params: {
  pillX: number;
  pillY: number;
  pillWidth: number;
  pillHeight: number;
  edge: FloatingEdge;
  menuWidth: number;
  menuHeight: number;
  screenWidth: number;
  screenHeight: number;
  insets: FloatingInsets;
  gap?: number;
  margin?: number;
}): { left: number; top: number } {
  const gap = params.gap ?? 8;
  const margin = params.margin ?? 12;

  const minLeft = params.insets.left + margin;
  const maxLeft = Math.max(minLeft, params.screenWidth - params.insets.right - margin - params.menuWidth);
  const preferredLeft =
    params.edge === 'right'
      ? params.pillX + params.pillWidth - params.menuWidth
      : params.pillX;
  const left = clamp(preferredLeft, minLeft, maxLeft);

  const minTop = params.insets.top + margin;
  const maxTop = Math.max(minTop, params.screenHeight - params.insets.bottom - margin - params.menuHeight);
  const spaceAbove = params.pillY - minTop;
  const spaceBelow = params.screenHeight - params.insets.bottom - margin - (params.pillY + params.pillHeight);

  const openAbove = spaceAbove >= params.menuHeight + gap || spaceAbove > spaceBelow;
  const preferredTop = openAbove
    ? params.pillY - params.menuHeight - gap
    : params.pillY + params.pillHeight + gap;
  const top = clamp(preferredTop, minTop, maxTop);

  return { left, top };
}

export function formatFloatingPillLabel(node: EchNode | null | undefined): string {
  if (node?.latency != null && Number.isFinite(node.latency)) {
    return `${Math.round(node.latency)}`;
  }
  return '';
}
