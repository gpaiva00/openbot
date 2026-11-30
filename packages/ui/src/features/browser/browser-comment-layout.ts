export interface BrowserCommentViewport {
  scrollX: number;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface BrowserCommentCanvasRect {
  width: number;
  height: number;
  left?: number;
  top?: number;
}

export interface BrowserCommentCardSize {
  width: number;
  height: number;
}

export interface BrowserCommentRect extends BrowserCommentPoint {
  width: number;
  height: number;
}

export interface BrowserCommentPlacementOptions {
  width?: number;
  markerSize?: number;
  gap?: number;
  avoid?: BrowserCommentRect | null;
}

export interface BrowserCommentPoint {
  x: number;
  y: number;
}

export interface BrowserCommentCanvasPoint extends BrowserCommentPoint {
  scale: number;
}

export function browserCommentMarkerContains(marker: BrowserCommentPoint, point: BrowserCommentPoint): boolean {
  return point.x >= marker.x - 5 && point.x <= marker.x + 31 && point.y >= marker.y - 31 && point.y <= marker.y + 5;
}

export function browserCommentViewHeight(
  cardHeight: number,
  menuHeights: readonly number[],
  maxHeight: number,
): number {
  const wanted = Math.max(cardHeight, ...menuHeights);
  return Math.max(0, Math.ceil(Math.min(wanted, maxHeight)));
}

export function browserCommentCanvasPoint(
  rect: BrowserCommentCanvasRect,
  viewport: BrowserCommentViewport,
  point: BrowserCommentPoint,
): BrowserCommentCanvasPoint | null {
  if (rect.width <= 0 || rect.height <= 0 || viewport.viewportWidth <= 0 || viewport.viewportHeight <= 0) return null;
  const scale = Math.min(rect.width / viewport.viewportWidth, rect.height / viewport.viewportHeight);
  const width = viewport.viewportWidth * scale;
  const height = viewport.viewportHeight * scale;
  const offsetX = (rect.width - width) / 2;
  const offsetY = (rect.height - height) / 2;
  return {
    x: (rect.left ?? 0) + offsetX + (point.x - viewport.scrollX) * scale,
    y: (rect.top ?? 0) + offsetY + (point.y - viewport.scrollY) * scale,
    scale,
  };
}

export function browserCommentPointerPoint(
  rect: BrowserCommentCanvasRect,
  viewport: BrowserCommentViewport,
  client: BrowserCommentPoint,
): BrowserCommentPoint | null {
  if (rect.width <= 0 || rect.height <= 0 || viewport.viewportWidth <= 0 || viewport.viewportHeight <= 0) return null;
  const scale = Math.min(rect.width / viewport.viewportWidth, rect.height / viewport.viewportHeight);
  const width = viewport.viewportWidth * scale;
  const height = viewport.viewportHeight * scale;
  const offsetX = (rect.width - width) / 2;
  const offsetY = (rect.height - height) / 2;
  const x = (client.x - offsetX) / scale;
  const y = (client.y - offsetY) / scale;
  if (x < 0 || x > viewport.viewportWidth || y < 0 || y > viewport.viewportHeight) return null;
  return { x, y };
}

export function browserCommentCardOrigin(
  rect: BrowserCommentCanvasRect,
  viewport: BrowserCommentViewport,
  point: BrowserCommentPoint,
  card: BrowserCommentCardSize,
  avoid: BrowserCommentRect | null = null,
): BrowserCommentPoint | null {
  const at = browserCommentCanvasPoint(rect, viewport, point);
  if (!at) return null;
  const placed = browserCommentCardPlacement(
    { x: rect.left ?? 0, y: rect.top ?? 0, width: rect.width, height: rect.height },
    at,
    card.height,
    { width: card.width, avoid },
  );
  return placed === null ? null : { x: placed.x, y: placed.y };
}

export function browserCommentCardPlacement(
  page: BrowserCommentRect,
  pin: BrowserCommentPoint,
  height: number,
  options: BrowserCommentPlacementOptions = {},
): BrowserCommentRect | null {
  const width = options.width ?? 360;
  const markerSize = options.markerSize ?? 26;
  const markerGap = options.gap ?? 6;
  const cardWidth = Math.min(Math.round(width), page.width);
  const cardHeight = Math.min(Math.round(height), page.height);
  if (pin.x < page.x || pin.x > page.x + page.width || pin.y < page.y || pin.y > page.y + page.height) return null;
  const gap = Math.round(markerSize + markerGap);
  const right = pin.x + gap;
  const left = pin.x - gap - cardWidth;
  const clampX = (value: number) => Math.min(Math.max(value, page.x), page.x + page.width - cardWidth);
  const y = Math.min(Math.max(pin.y, page.y), page.y + page.height - cardHeight);
  const rightRect = { x: clampX(right), y, width: cardWidth, height: cardHeight };
  const leftRect = { x: clampX(left), y, width: cardWidth, height: cardHeight };
  const avoid = options.avoid ?? null;
  if (!avoid) {
    const wantedX = right + cardWidth <= page.x + page.width ? right : left;
    return { x: clampX(wantedX), y, width: cardWidth, height: cardHeight };
  }
  if (!intersects(rightRect, avoid)) return rightRect;
  if (!intersects(leftRect, avoid)) return leftRect;
  return { x: clampX(avoid.x - cardWidth - markerGap), y, width: cardWidth, height: cardHeight };
}

function intersects(first: BrowserCommentRect, second: BrowserCommentRect): boolean {
  return (
    first.x < second.x + second.width &&
    first.x + first.width > second.x &&
    first.y < second.y + second.height &&
    first.y + first.height > second.y
  );
}
