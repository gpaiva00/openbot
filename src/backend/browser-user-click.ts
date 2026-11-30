import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import {
  ANNOTATE_TEXT_CHARACTERS,
  BROWSER_ANNOTATE_CONTEXT_CHARACTERS,
  type BrowserAnnotateRect,
  type BrowserAnnotateTarget,
} from "./browser-annotate";
import {
  BROWSER_ANNOTATE_ANCHOR_STEPS,
  BROWSER_ANNOTATE_MAX_ANCHOR_CHARACTERS,
  type BrowserAnnotateAnchor,
  isBrowserAnnotateAnchor,
} from "./browser-annotate-anchor";
import {
  automationContextId,
  frameAutomationContextId,
  recordValue,
  type SendCommand,
  stringValue,
} from "./browser-cdp-values";
import type { BrowserOperationError } from "./browser-effects";
import { stepText, USER_BROWSING_TEXT_CHARACTERS } from "./user-browsing-log";

export const CLICK_READ_TIMEOUT_MS = 1_000;
const MAX_CLICK_FRAME_DEPTH = 8;
const CLICK_FRAME_GLOBAL = "__openbotClickFrame";

const clickTargetScript = `(hit) => {
  let target = null;
  for (let node = hit; node && !target; node = node.getRootNode().host || null)
    target = node.closest("a[href],button,input,select,textarea,summary,label,[role],[contenteditable]");
  if (!target) return null;
  const tag = target.tagName.toLowerCase();
  const type = (target.getAttribute("type") || "").toLowerCase();
  if (tag === "input" && type === "password") return null;
  if (/password|one-time-code|cc-/.test(target.getAttribute("autocomplete") || "")) return null;
  const inputRoles = { checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button", range: "slider", search: "searchbox" };
  const tagRoles = { a: "link", button: "button", select: "combobox", textarea: "textbox", summary: "button", label: "label" };
  const textRoles = ["link", "button", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "switch", "treeitem", "label"];
  const explicitRole = target.getAttribute("role");
  const role = (explicitRole === "img" ? "image" : explicitRole) || (tag === "input" ? inputRoles[type] || "textbox" : tagRoles[tag]) || tag;
  const text = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const tree = target.getRootNode();
  const byId = (id) => (typeof tree.getElementById === "function" ? tree : document).getElementById(id);
  const labelled = text((target.getAttribute("aria-labelledby") || "").split(/\\s+/).map((id) => byId(id)?.textContent || "").join(" "));
  const editable = target.isContentEditable || tag === "textarea" || (tag === "input" && !["checkbox", "radio", "button", "submit", "reset", "image", "range"].includes(type)) || tag === "select";
  const fieldLabel = () => text([...(target.labels || [])].map((label) => label.textContent).join(" ")) || text(target.getAttribute("placeholder"));
  const valueNamed = tag === "input" && ["button", "submit", "reset"].includes(type);
  const name =
    text(target.getAttribute("aria-label")) ||
    labelled ||
    (editable || (tag === "input" && !valueNamed) ? fieldLabel() : "") ||
    (valueNamed ? text(target.value) : "") ||
    (!editable && textRoles.includes(role) ? text(target.innerText) : "") ||
    text(target.getAttribute("title")) ||
    text(target.getAttribute("alt"));
  return { role, name: name.slice(0, ${USER_BROWSING_TEXT_CHARACTERS * 2}) };
}`;

const annotateTargetScript = `(hit, point) => {
  const text = (value) => (value || "").replace(/\\s+/g, " ").trim();
  const controlRoles = ["link", "button", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "switch", "treeitem", "textbox", "searchbox", "combobox", "slider", "spinbutton"];
  const controls = ["a[href]", "button", "input", "select", "textarea", "summary", "label", "[contenteditable]", ...controlRoles.map((role) => '[role="' + role + '"]')].join(",");
  let control = null;
  for (let node = hit; node && !control; node = node.getRootNode().host || null)
    control = node.closest(controls);
  const element = control || hit;
  if (!element || element === document.documentElement || element === document.body) return { rect: null, target: null };
  const tag = element.tagName.toLowerCase();
  const type = (element.getAttribute("type") || "").toLowerCase();
  const autocomplete = element.getAttribute("autocomplete") || "";
  const sensitive = (tag === "input" && type === "password") || /password|one-time-code|cc-/.test(autocomplete);
  const box = element.getBoundingClientRect();
  const rect = { x: box.left, y: box.top, width: box.width, height: box.height };
  if (sensitive) return { rect, target: null };
  const inputRoles = { checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button", range: "slider", search: "searchbox" };
  const tagRoles = { a: "link", button: "button", select: "combobox", textarea: "textbox", summary: "button", label: "label" };
  const ariaRoles = { h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", p: "paragraph", img: "image", li: "listitem", td: "cell", th: "cell", section: "region", article: "article", nav: "navigation", header: "banner", footer: "contentinfo", aside: "complementary", main: "main", form: "form", figure: "figure", table: "table" };
  const tree = element.getRootNode();
  const byId = (id) => (typeof tree.getElementById === "function" ? tree : document).getElementById(id);
  const labelled = text((element.getAttribute("aria-labelledby") || "").split(/\\s+/).map((id) => byId(id)?.textContent || "").join(" "));
  const anchorOf = () => {
    if (!point || element.getRootNode() !== document) return null;
    if (element === document.documentElement || element === document.body) return null;
    if (!(box.width > 0) || !(box.height > 0)) return null;
    const parts = [];
    let node = element;
    let rooted = false;
    for (let step = 0; step < ${BROWSER_ANNOTATE_ANCHOR_STEPS}; step += 1) {
      if (!node) return null;
      if (node === document.documentElement || node === document.body) {
        parts.unshift(node.tagName.toLowerCase() + ":nth-of-type(1)");
        rooted = true;
        break;
      }
      const id = node.id;
      if (id && /^[A-Za-z][\\w-]{0,63}$/.test(id) && !/\\d{4}/.test(id)) {
        parts.unshift("#" + (globalThis.CSS && CSS.escape ? CSS.escape(id) : id));
        rooted = true;
        break;
      }
      const parent = node.parentElement;
      if (!parent) return null;
      const tag = node.tagName.toLowerCase();
      let index = 1;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling)
        if (sibling.tagName === node.tagName) index += 1;
      parts.unshift(tag + ":nth-of-type(" + index + ")");
      node = parent;
    }
    if (!rooted || parts.length === 0) return null;
    const selector = parts.join(" > ");
    if (selector.length > ${BROWSER_ANNOTATE_MAX_ANCHOR_CHARACTERS}) return null;
    return {
      selector,
      fx: Math.min(1, Math.max(0, (point.x - box.left) / box.width)),
      fy: Math.min(1, Math.max(0, (point.y - box.top) / box.height)),
    };
  };
  const contextOf = () => {
    const landmarkSelector = "main,nav,aside,header,footer,section,article,form,figure,dialog,[role='main'],[role='navigation'],[role='complementary'],[role='banner'],[role='contentinfo'],[role='region'],[role='dialog'],[role='form'],[role='figure']";
    const labelledText = (node) => text(node.getAttribute("aria-label")) || text((node.getAttribute("aria-labelledby") || "").split(/\\s+/).map((id) => byId(id)?.textContent || "").join(" "));
    const landmark = element.closest(landmarkSelector);
    const landmarkLabel = landmark ? labelledText(landmark) : "";
    if (landmarkLabel) return landmarkLabel.slice(0, ${BROWSER_ANNOTATE_CONTEXT_CHARACTERS});
    const scope = element.closest("main,article") ?? document;
    const headings = [...scope.querySelectorAll("h1,h2,h3,h4,h5,h6,[role='heading']")].filter((heading) => {
      if (heading === element || heading.getClientRects().length === 0) return false;
      const style = getComputedStyle(heading);
      return style.display !== "none" && style.visibility !== "hidden";
    });
    let nearest = null;
    for (const heading of headings) {
      if (!(heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      nearest = heading;
    }
    if (!nearest) return "";
    const headingLabel = labelledText(nearest) || text(nearest.innerText);
    return headingLabel.slice(0, ${BROWSER_ANNOTATE_CONTEXT_CHARACTERS});
  };
  const ownLabel = text(element.getAttribute("aria-label")) || labelled;
  const hasField = element.isContentEditable || element.querySelector("input,select,textarea,[contenteditable]") !== null;
  if (control) {
    const editable = element.isContentEditable || tag === "textarea" || (tag === "input" && !["checkbox", "radio", "button", "submit", "reset", "image", "range"].includes(type)) || tag === "select";
    const fieldLabel = () => text([...(element.labels || [])].map((label) => label.textContent).join(" ")) || text(element.getAttribute("placeholder"));
    const valueNamed = tag === "input" && ["button", "submit", "reset"].includes(type);
    const explicitRole = element.getAttribute("role");
    const role = (explicitRole === "img" ? "image" : explicitRole) || (tag === "input" ? inputRoles[type] || "textbox" : tagRoles[tag]) || tag;
    const name =
      ownLabel ||
      (editable || (tag === "input" && !valueNamed) ? fieldLabel() : "") ||
      (valueNamed ? text(element.value) : "") ||
      (!editable && !hasField ? text(element.innerText) : "") ||
      text(element.getAttribute("title")) ||
      text(element.getAttribute("alt"));
    return { rect, target: { role, name: name.slice(0, ${ANNOTATE_TEXT_CHARACTERS * 2}) }, anchor: anchorOf(), context: contextOf() };
  }
  const explicitRole = element.getAttribute("role");
  const role = (explicitRole === "img" ? "image" : explicitRole) || ariaRoles[tag] || (text(element.innerText) ? "text" : "section");
  const name =
    ownLabel ||
    text(element.getAttribute("alt")) ||
    text(element.getAttribute("title")) ||
    (hasField ? "" : text(element.innerText));
  return { rect, target: { role, name: name.slice(0, ${ANNOTATE_TEXT_CHARACTERS * 2}) }, anchor: anchorOf(), context: contextOf() };
}`;

const clickScript = (point: { x: number; y: number } | null, byHover: boolean) => `(() => {
  const point = ${JSON.stringify(point)};
  const isFrame = (element) => element?.tagName === "IFRAME" || element?.tagName === "FRAME";
  let hit = null;
  if (${byHover}) {
    for (let scope = document; scope; ) {
      const hovered = scope.querySelectorAll(":hover");
      if (hovered.length === 0) break;
      hit = hovered[hovered.length - 1];
      scope = hit.shadowRoot;
    }
  }
  if (point && !isFrame(hit)) {
    hit = document.elementFromPoint(point.x, point.y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(point.x, point.y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
  }
  if (isFrame(hit)) {
    globalThis.${CLICK_FRAME_GLOBAL} = hit;
    const box = hit.getBoundingClientRect();
    const style = getComputedStyle(hit);
    return {
      frameLeft: box.left + hit.clientLeft + (parseFloat(style.paddingLeft) || 0),
      frameTop: box.top + hit.clientTop + (parseFloat(style.paddingTop) || 0),
    };
  }
  if (!point || !hit) return null;
  return (${clickTargetScript})(hit);
})()`;

const annotateScript = (point: { x: number; y: number } | null, byHover: boolean) => `(() => {
  const point = ${JSON.stringify(point)};
  const isFrame = (element) => element?.tagName === "IFRAME" || element?.tagName === "FRAME";
  let hit = null;
  if (${byHover}) {
    for (let scope = document; scope; ) {
      const hovered = scope.querySelectorAll(":hover");
      if (hovered.length === 0) break;
      hit = hovered[hovered.length - 1];
      scope = hit.shadowRoot;
    }
  }
  if (point && !isFrame(hit)) {
    hit = document.elementFromPoint(point.x, point.y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(point.x, point.y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
  }
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  if (isFrame(hit)) {
    globalThis.${CLICK_FRAME_GLOBAL} = hit;
    const box = hit.getBoundingClientRect();
    const style = getComputedStyle(hit);
    return {
      scrollX,
      scrollY,
      frameLeft: box.left + hit.clientLeft + (parseFloat(style.paddingLeft) || 0),
      frameTop: box.top + hit.clientTop + (parseFloat(style.paddingTop) || 0),
    };
  }
  const annotated = (${annotateTargetScript})(hit, point);
  return { scrollX, scrollY, target: annotated.target, rect: annotated.rect, anchor: annotated.anchor, context: annotated.context };
})()`;

export const readClickTarget = Effect.fn("Browser.readClickTarget")(function* (
  send: SendCommand,
  frameSession: (frameId: string) => string | undefined,
  x: number,
  y: number,
  inPage: boolean,
) {
  let sessionId: string | undefined;
  let contextId = yield* automationContextId(send);
  let point = inPage ? { x, y } : null;
  for (let depth = 0; depth <= MAX_CLICK_FRAME_DEPTH; depth += 1) {
    const expression = clickScript(point && { x: Math.round(point.x), y: Math.round(point.y) }, !inPage);
    const read = yield* send("Runtime.evaluate", { expression, contextId, returnByValue: true }, sessionId);
    const value = recordValue(read.result)?.value;
    if (!isDynamicRecord(value)) return null;
    if (!isNumber(value.frameLeft) || !isNumber(value.frameTop)) {
      if (!isString(value.role)) return null;
      const role = stepText(value.role);
      const name = isString(value.name) ? stepText(value.name) : "";
      return role ? { role, ...(name ? { name } : {}) } : null;
    }
    const owner = yield* send(
      "Runtime.evaluate",
      {
        expression: `(() => { const frame = globalThis.${CLICK_FRAME_GLOBAL}; globalThis.${CLICK_FRAME_GLOBAL} = null; return frame; })()`,
        contextId,
        returnByValue: false,
      },
      sessionId,
    );
    const objectId = stringValue(recordValue(owner.result)?.objectId);
    if (!objectId) return null;
    const described = yield* send("DOM.describeNode", { objectId }, sessionId);
    yield* send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore);
    const frameId = stringValue(recordValue(described.node)?.frameId);
    if (!frameId) return null;
    const inner = point && { x: point.x - value.frameLeft, y: point.y - value.frameTop };
    const frameSessionId = frameSession(frameId);
    if (frameSessionId === undefined) {
      contextId = yield* frameAutomationContextId(send, frameId, sessionId);
      point = inner;
    } else {
      sessionId = frameSessionId;
      contextId = yield* automationContextId(send, sessionId);
      point = inPage ? inner : { x, y };
    }
  }
  return null;
});

export interface BrowserAnnotatePointRead {
  point: { x: number; y: number };
  target: BrowserAnnotateTarget | null;
  rect: BrowserAnnotateRect | null;
  anchor: BrowserAnnotateAnchor | null;
  context: string | null;
}

export const readAnnotatePoint = Effect.fn("Browser.readAnnotatePoint")(function* (
  send: SendCommand,
  frameSession: (frameId: string) => string | undefined,
  x: number,
  y: number,
  byHover: boolean,
  frameOwnPixels: boolean,
): Effect.fn.Return<BrowserAnnotatePointRead | null, BrowserOperationError> {
  let sessionId: string | undefined;
  let contextId = yield* automationContextId(send);
  let point = { x, y };
  let pageX = x;
  let pageY = y;
  let offsetX = 0;
  let offsetY = 0;
  let scrollX = 0;
  let scrollY = 0;
  for (let depth = 0; depth <= MAX_CLICK_FRAME_DEPTH; depth += 1) {
    const expression = annotateScript({ x: Math.round(point.x), y: Math.round(point.y) }, byHover);
    const read = yield* send("Runtime.evaluate", { expression, contextId, returnByValue: true }, sessionId);
    const value = recordValue(read.result)?.value;
    if (!isDynamicRecord(value)) return null;
    if (depth === 0) {
      scrollX = isNumber(value.scrollX) ? value.scrollX : 0;
      scrollY = isNumber(value.scrollY) ? value.scrollY : 0;
    }
    if (!isNumber(value.frameLeft) || !isNumber(value.frameTop)) {
      const target = isDynamicRecord(value.target) ? annotateTarget(value.target) : null;
      return {
        point: { x: pageX + scrollX, y: pageY + scrollY },
        target,
        rect: annotateRect(value.rect, offsetX + scrollX, offsetY + scrollY),
        anchor: depth === 0 && isBrowserAnnotateAnchor(value.anchor) ? value.anchor : null,
        context:
          depth === 0 && isString(value.context) ? stepText(value.context, BROWSER_ANNOTATE_CONTEXT_CHARACTERS) : null,
      };
    }
    const owner = yield* send(
      "Runtime.evaluate",
      {
        expression: `(() => { const frame = globalThis.${CLICK_FRAME_GLOBAL}; globalThis.${CLICK_FRAME_GLOBAL} = null; return frame; })()`,
        contextId,
        returnByValue: false,
      },
      sessionId,
    );
    const objectId = stringValue(recordValue(owner.result)?.objectId);
    if (!objectId) return null;
    const described = yield* send("DOM.describeNode", { objectId }, sessionId);
    yield* send("Runtime.releaseObject", { objectId }, sessionId).pipe(Effect.ignore);
    const frameId = stringValue(recordValue(described.node)?.frameId);
    if (!frameId) return null;
    const frameSessionId = frameSession(frameId);
    offsetX += value.frameLeft;
    offsetY += value.frameTop;
    if (frameOwnPixels && frameSessionId !== undefined) {
      point = { x, y };
      pageX = x + offsetX;
      pageY = y + offsetY;
    } else {
      point = { x: point.x - value.frameLeft, y: point.y - value.frameTop };
    }
    if (frameSessionId === undefined) {
      contextId = yield* frameAutomationContextId(send, frameId, sessionId);
    } else {
      sessionId = frameSessionId;
      contextId = yield* automationContextId(send, sessionId);
    }
  }
  return null;
});

function annotateRect(value: unknown, offsetX: number, offsetY: number): BrowserAnnotateRect | null {
  if (!isDynamicRecord(value)) return null;
  if (!isNumber(value.x) || !isNumber(value.y) || !isNumber(value.width) || !isNumber(value.height)) return null;
  return { x: value.x + offsetX, y: value.y + offsetY, width: value.width, height: value.height };
}

function annotateTarget(value: { role?: unknown; name?: unknown }): BrowserAnnotateTarget | null {
  if (!isString(value.role)) return null;
  const role = stepText(value.role, ANNOTATE_TEXT_CHARACTERS);
  const name = isString(value.name) ? stepText(value.name, ANNOTATE_TEXT_CHARACTERS) : "";
  return role ? { role, ...(name ? { name } : {}) } : null;
}
