import type { BrowserAnnotatePin } from "@openbot/contracts/ipc";

const HOST_GLOBAL = "__openbotAnnotateMarkers";
const MARKER_SIZE = 26;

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
  ["width", `${MARKER_SIZE}px`],
  ["height", `${MARKER_SIZE}px`],
  ["margin", "0"],
  ["padding", "0"],
  ["border", "0"],
  ["border-radius", `${MARKER_SIZE}px`],
  ["background", "#e11d48"],
  ["box-shadow", "0 0 0 2px #ffffff"],
  ["color", "#ffffff"],
  ["font", "600 14px/26px system-ui, sans-serif"],
  ["text-align", "center"],
  ["pointer-events", "none"],
];

export function annotateMarkersScript(pins: readonly BrowserAnnotatePin[]): string {
  const markers = pins.map((pin, index) => ({ x: pin.x, y: pin.y, label: String(index + 1) }));
  return `(() => {
  const markers = ${JSON.stringify(markers)};
  const hostStyle = ${JSON.stringify(HOST_STYLE)};
  const markerStyle = ${JSON.stringify(MARKER_STYLE)};
  const existing = globalThis.${HOST_GLOBAL};
  if (markers.length === 0 && (!existing || !existing.host)) return true;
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
  if (markers.length === 0) {
    host.remove();
    delete globalThis.${HOST_GLOBAL};
    return true;
  }
  const anchor = host.getBoundingClientRect();
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  for (const marker of markers) {
    const element = document.createElement("div");
    element.textContent = marker.label;
    for (const [name, value] of markerStyle) element.style.setProperty(name, value, "important");
    element.style.setProperty("left", String(Math.round(marker.x - scrollX - anchor.left - ${MARKER_SIZE / 2})) + "px", "important");
    element.style.setProperty("top", String(Math.round(marker.y - scrollY - anchor.top - ${MARKER_SIZE / 2})) + "px", "important");
    root.appendChild(element);
  }
  return true;
})()`;
}
