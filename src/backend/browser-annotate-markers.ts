import { isHexColor, needsContrastRing, readableInk } from "@openbot/brand/color-contrast";
import { BROWSER_ANNOTATE_MARKER_SIZE, type BrowserAnnotateRect } from "./browser-annotate";
import type { BrowserAnnotateAnchor } from "./browser-annotate-anchor";

export interface BrowserAnnotateDrawMarker {
  x: number;
  y: number;
  label?: string;
  dot?: boolean;
}

export interface BrowserAnnotateResolveEntry {
  id: string;
  anchor: BrowserAnnotateAnchor;
}

const HOST_GLOBAL = "__openbotAnnotateMarkers";

const HOST_STYLE: readonly (readonly [string, string])[] = [
  ["position", "absolute"],
  ["left", "0"],
  ["top", "0"],
  ["width", "0"],
  ["height", "0"],
  ["margin", "0"],
  ["padding", "0"],
  ["border", "0"],
  ["pointer-events", "none"],
  ["z-index", "2147483647"],
];

const MARKER_STYLE: readonly (readonly [string, string])[] = [
  ["position", "absolute"],
  ["width", `${BROWSER_ANNOTATE_MARKER_SIZE}px`],
  ["height", `${BROWSER_ANNOTATE_MARKER_SIZE}px`],
  ["margin", "0"],
  ["padding", "0"],
  ["border", "0"],
  ["border-radius", "50% 50% 50% 0"],
  ["background", "#2563eb"],
  ["box-shadow", "0 0 0 2px #ffffff"],
  ["color", "#ffffff"],
  ["font", "600 14px/26px system-ui, sans-serif"],
  ["text-align", "center"],
  ["pointer-events", "none"],
];

const OUTLINE_STYLE: readonly (readonly [string, string])[] = [
  ["position", "absolute"],
  ["margin", "0"],
  ["padding", "0"],
  ["box-sizing", "border-box"],
  ["border", "2px solid #2563eb"],
  ["background", "rgba(37, 99, 235, 0.12)"],
  ["border-radius", "4px"],
  ["pointer-events", "none"],
];

export function annotateMarkersScript(
  pins: readonly BrowserAnnotateDrawMarker[],
  outline: BrowserAnnotateRect | null = null,
  color = "#2563eb",
): string {
  const markerColor = isHexColor(color) ? color.toLowerCase() : "#2563eb";
  const ink = readableInk(markerColor);
  const ring = needsContrastRing(markerColor);
  const rgb = Number.parseInt(markerColor.slice(1), 16);
  const outlineFill = `rgba(${(rgb >> 16) & 0xff}, ${(rgb >> 8) & 0xff}, ${rgb & 0xff}, 0.12)`;
  const markers = pins.map((pin, index) => ({
    x: pin.x,
    y: pin.y,
    label: pin.label ?? String(index + 1),
    dot: pin.dot === true,
  }));
  const shape = outline && { x: outline.x, y: outline.y, width: outline.width, height: outline.height };
  return `(() => {
  const markers = ${JSON.stringify(markers)};
  const outline = ${JSON.stringify(shape)};
  const hostStyle = ${JSON.stringify(HOST_STYLE)};
  const markerStyle = ${JSON.stringify(MARKER_STYLE)}.map(([name, value]) => {
    if (name === "background") return [name, ${JSON.stringify(markerColor)}];
    if (name === "color") return [name, ${JSON.stringify(ink)}];
    if (name === "box-shadow") return [name, ${JSON.stringify(ring ? "0 0 0 2px #ffffff, 0 0 0 3px #111827" : "0 0 0 2px #ffffff")}];
    return [name, value];
  });
  const outlineStyle = ${JSON.stringify(OUTLINE_STYLE)}.map(([name, value]) => [
    name,
    name === "border" ? "2px solid ${markerColor}" : name === "background" ? ${JSON.stringify(outlineFill)} : value,
  ]);
  const existing = globalThis.${HOST_GLOBAL};
  if (markers.length === 0 && !outline && (!existing || !existing.host)) return true;
  let host = existing && existing.host && existing.host.isConnected ? existing.host : null;
  let root = host ? existing.root : null;
  if (!host) {
    host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    for (const [name, value] of hostStyle) host.style.setProperty(name, value, "important");
    root = host.attachShadow({ mode: "closed" });
    globalThis.${HOST_GLOBAL} = { host, root };
  }
  if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
  while (root.firstChild) root.removeChild(root.firstChild);
  if (markers.length === 0 && !outline) {
    host.remove();
    delete globalThis.${HOST_GLOBAL};
    return true;
  }
  const anchor = host.getBoundingClientRect();
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  if (outline) {
    const element = document.createElement("div");
    for (const [name, value] of outlineStyle) element.style.setProperty(name, value, "important");
    element.style.setProperty("left", String(Math.round(outline.x - scrollX - anchor.left)) + "px", "important");
    element.style.setProperty("top", String(Math.round(outline.y - scrollY - anchor.top)) + "px", "important");
    element.style.setProperty("width", String(Math.max(0, Math.round(outline.width))) + "px", "important");
    element.style.setProperty("height", String(Math.max(0, Math.round(outline.height))) + "px", "important");
    root.appendChild(element);
  }
  for (const marker of markers) {
    const element = document.createElement("div");
    element.textContent = marker.label;
    for (const [name, value] of markerStyle) element.style.setProperty(name, value, "important");
    element.style.setProperty("left", String(Math.round(marker.x - scrollX - anchor.left)) + "px", "important");
    element.style.setProperty("top", String(Math.round(marker.y - scrollY - anchor.top - ${BROWSER_ANNOTATE_MARKER_SIZE})) + "px", "important");
    if (marker.dot) {
      const dot = document.createElement("span");
      dot.style.setProperty("position", "absolute", "important");
      dot.style.setProperty("top", "-2px", "important");
      dot.style.setProperty("right", "-2px", "important");
      dot.style.setProperty("width", "8px", "important");
      dot.style.setProperty("height", "8px", "important");
      dot.style.setProperty("border-radius", "50%", "important");
      dot.style.setProperty("background", ${JSON.stringify(markerColor)}, "important");
      dot.style.setProperty("box-shadow", "0 0 0 1px #ffffff", "important");
      element.appendChild(dot);
    }
    root.appendChild(element);
  }
  return true;
})()`;
}

export function annotateAnchorsScript(entries: readonly BrowserAnnotateResolveEntry[]): string {
  const input = entries.map((entry) => ({
    id: entry.id,
    selector: entry.anchor.selector,
    fx: entry.anchor.fx,
    fy: entry.anchor.fy,
  }));
  return `(() => {
  const entries = ${JSON.stringify(input)};
  return entries.map((entry) => {
    try {
      const element = document.querySelector(entry.selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return null;
      return {
        id: entry.id,
        x: window.scrollX + box.left + box.width * entry.fx,
        y: window.scrollY + box.top + box.height * entry.fy,
      };
    } catch {
      return null;
    }
  });
})()`;
}

export function annotateScrollScript(x: number, y: number): string {
  return `(() => {
  window.scrollTo({
    left: Math.max(0, ${x} - window.innerWidth / 2),
    top: Math.max(0, ${y} - window.innerHeight / 2),
    behavior: "instant",
  });
  return true;
})()`;
}
