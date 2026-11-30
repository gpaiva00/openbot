import { isDeepStrictEqual } from "node:util";
import type { BrowserCommentAction, BrowserCommentPresentation } from "@openbot/contracts/ipc";
import {
  BROWSER_COMMENT_LIMITS,
  BROWSER_COMMENT_WIDTH,
  browserCommentPresentationId,
  IPC_ENDPOINTS,
} from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Schema, Semaphore } from "effect";
import { type BrowserWindow, type Input, type Rectangle, type WebContents, WebContentsView } from "electron";
import { BROWSER_ANNOTATE_MARKER_SIZE } from "../backend/browser-annotate";
import type { BrowserMainPage } from "../backend/browser-host";
import { causeHelpers } from "../backend/effect-boundary";
import { onTilingLinuxDesktop } from "./linux-tiling-desktop";
import { sendToRenderer } from "./renderer-ipc";
import { isTrustedRendererUrl } from "./trusted-renderer";

const logger = createOpenBotLogger("browser-comment-overlay");

const INITIAL_HEIGHT = 120;
const MARKER_GAP = 6;
const LIST_WIDTH = 340;
const LIST_MARGIN = 8;

export interface BrowserCommentPoint {
  x: number;
  y: number;
}

export interface BrowserCommentScroll {
  x: number;
  y: number;
}

export interface BrowserCommentLocation {
  point: BrowserCommentPoint;
}

export interface BrowserCommentOverlayOptions {
  mainWindow: BrowserWindow;
  preloadPath: string;
  load: (contents: WebContents) => Promise<void>;
  forwardShortcut: (input: Input) => boolean;
  locate: (tabId: string, id: string) => BrowserCommentLocation | null;
  locatePreview: (tabId: string, commentId: string) => BrowserCommentLocation | null;
  relocate: (tabId: string, id: string) => BrowserCommentLocation | null;
  allowed: (tabId: string) => boolean;
  openCard: (tabId: string, id: string) => void;
  closeCard: (tabId: string) => void;
  closePreview: (tabId: string) => void;
  openList: (tabId: string) => void;
  closeList: (tabId: string) => void;
  focusPage: (tabId: string) => void;
}

export function browserCommentLayout(
  page: BrowserMainPage,
  pin: BrowserCommentPoint,
  scroll: BrowserCommentScroll,
  height: number,
  width = BROWSER_COMMENT_WIDTH,
): Rectangle | null {
  const zoom = page.zoomFactor > 0 ? page.zoomFactor : 1;
  const cardWidth = Math.min(Math.round(width * zoom), page.bounds.width);
  const cardHeight = Math.min(Math.round(height * zoom), page.bounds.height);
  const pinX = page.bounds.x + Math.round((pin.x - scroll.x) * zoom);
  const pinY = page.bounds.y + Math.round((pin.y - scroll.y) * zoom);
  if (
    pinX < page.bounds.x ||
    pinX > page.bounds.x + page.bounds.width ||
    pinY < page.bounds.y ||
    pinY > page.bounds.y + page.bounds.height
  ) {
    return null;
  }
  const gap = Math.round((BROWSER_ANNOTATE_MARKER_SIZE / 2 + MARKER_GAP) * zoom);
  const right = pinX + gap;
  const left = pinX - gap - cardWidth;
  const wantedX = right + cardWidth <= page.bounds.x + page.bounds.width ? right : left;
  const x = Math.min(Math.max(wantedX, page.bounds.x), page.bounds.x + page.bounds.width - cardWidth);
  const y = Math.min(Math.max(pinY, page.bounds.y), page.bounds.y + page.bounds.height - cardHeight);
  return { x, y, width: cardWidth, height: cardHeight };
}

export function browserCommentListLayout(page: BrowserMainPage, height: number, width = LIST_WIDTH): Rectangle | null {
  const zoom = page.zoomFactor > 0 ? page.zoomFactor : 1;
  const cardWidth = Math.min(Math.round(width * zoom), page.bounds.width);
  const margin = Math.round(LIST_MARGIN * zoom);
  const cardHeight = Math.min(Math.round(height * zoom), page.bounds.height - margin * 2);
  if (cardHeight <= 0) return null;
  return {
    x: page.bounds.x + page.bounds.width - cardWidth - margin,
    y: page.bounds.y + margin,
    width: cardWidth,
    height: cardHeight,
  };
}

export class BrowserCommentOverlayFailed extends Schema.TaggedError<BrowserCommentOverlayFailed>()(
  "BrowserCommentOverlayFailed",
  { cause: Schema.Defect() },
) {}

const { io: overlayCall } = causeHelpers(BrowserCommentOverlayFailed);

export class BrowserCommentOverlay {
  readonly #options: BrowserCommentOverlayOptions;
  readonly #creation = Semaphore.makeUnsafe(1);
  #view: WebContentsView | null = null;
  #loaded = false;
  #presentation: BrowserCommentPresentation | null = null;
  #location: BrowserCommentLocation | null = null;
  #floating = false;
  #page: BrowserMainPage | null = null;
  #scroll: BrowserCommentScroll = { x: 0, y: 0 };
  #scrollKnown = false;
  #height = INITIAL_HEIGHT;
  #focused = false;
  #destroyed = false;

  constructor(options: BrowserCommentOverlayOptions) {
    this.#options = options;
  }

  get mainRendererIds(): ReadonlySet<number> {
    const window = this.#options.mainWindow;
    return new Set(window.isDestroyed() ? [] : [window.webContents.id]);
  }

  get overlayRendererIds(): ReadonlySet<number> {
    const view = this.#view;
    return new Set(view && !view.webContents.isDestroyed() ? [view.webContents.id] : []);
  }

  get presentation(): BrowserCommentPresentation | null {
    const presentation = this.#presentation;
    return presentation ? { ...presentation, maxHeight: this.#maxHeight() } : null;
  }

  readonly publish = Effect.fn("BrowserCommentOverlay.publish")(function* (
    this: BrowserCommentOverlay,
    presentation: BrowserCommentPresentation | null,
  ): Effect.fn.Return<void, BrowserCommentOverlayFailed> {
    if (this.#destroyed) return;
    if (presentation === null) {
      this.#clear();
      return;
    }
    if (!this.#options.allowed(presentation.tabId)) {
      this.#clear();
      return;
    }
    if (isDeepStrictEqual(this.#presentation, presentation) && this.#view) return;
    const previous = this.#presentation;
    const targetId = browserCommentPresentationId(presentation);
    const preview = presentation.kind === "preview";
    const list = presentation.kind === "list";
    const sameCard =
      previous !== null &&
      previous.tabId === presentation.tabId &&
      browserCommentPresentationId(previous) === targetId &&
      previous.kind !== "preview" &&
      !preview;
    if (list && previous !== null && previous.kind !== "list")
      this.#options[previous.kind === "preview" ? "closePreview" : "closeCard"](previous.tabId);
    this.#presentation = presentation;
    this.#floating = presentation.kind === "thread" && presentation.floating === true;
    if (sameCard && this.#view) {
      if (this.#loaded) this.#sendPresentation(this.#view, presentation);
      this.#sync();
      return;
    }
    if (previous?.kind === "preview" && !preview) this.#options.closePreview(previous.tabId);
    const location = preview
      ? this.#options.locatePreview(presentation.tabId, targetId)
      : this.#floating
        ? null
        : this.#options.locate(presentation.tabId, targetId);
    this.#location = location;
    this.#scroll = { x: 0, y: 0 };
    this.#scrollKnown = false;
    this.#focused = false;
    if (!location && !this.#floating && !list) {
      if (preview) this.#options.closePreview(presentation.tabId);
      else this.#options.closeCard(presentation.tabId);
      this.#sync();
      return;
    }
    yield* this.#ensureView();
    if (list) this.#options.openList(presentation.tabId);
    else if (!preview && !this.#floating) this.#options.openCard(presentation.tabId, targetId);
    const view = this.#view;
    if (view && this.#loaded) this.#sendPresentation(view, presentation);
    this.#sync();
  }).bind(this);

  setPage(page: BrowserMainPage | null): void {
    if (this.#destroyed) return;
    this.#page = page;
    const view = this.#view;
    const presentation = this.#presentation;
    if (view && presentation && this.#loaded) this.#sendPresentation(view, presentation);
    this.#sync();
  }

  setScroll(tabId: string, scroll: BrowserCommentScroll): void {
    if (this.#destroyed || this.#presentation?.tabId !== tabId) return;
    const known = this.#scrollKnown;
    const previous = this.#scroll;
    const previousLocation = this.#location;
    this.#scroll = scroll;
    this.#scrollKnown = true;
    const presentation = this.#presentation;
    let moved = false;
    if (presentation && !this.#floating && presentation.kind !== "list") {
      const relocated = this.#options.relocate(presentation.tabId, browserCommentPresentationId(presentation));
      moved =
        (relocated === null) !== (previousLocation === null) ||
        (relocated !== null &&
          previousLocation !== null &&
          (previousLocation.point.x !== relocated.point.x || previousLocation.point.y !== relocated.point.y));
      this.#location = relocated;
    }
    if (known && previous.x === scroll.x && previous.y === scroll.y && !moved) return;
    this.#sync();
  }

  setHeight(height: number): void {
    if (this.#destroyed || !Number.isFinite(height) || height < 0) return;
    const next = Math.min(Math.round(height), BROWSER_COMMENT_LIMITS.height);
    if (next === this.#height) return;
    this.#height = next;
    this.#sync();
  }

  endSession(tabId: string): void {
    if (this.#destroyed || this.#presentation?.tabId !== tabId) return;
    this.#clear();
  }

  performAction(action: BrowserCommentAction): void {
    if (this.#destroyed) return;
    sendToRenderer(this.#options.mainWindow, IPC_ENDPOINTS.browserComment.action, action);
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#presentation = null;
    this.#location = null;
    this.#floating = false;
    this.#page = null;
    const view = this.#view;
    if (view) this.#dropView(view);
  }

  readonly #ensureView = Effect.fn("BrowserCommentOverlay.ensureView")(function* (this: BrowserCommentOverlay) {
    yield* this.#creation.withPermit(
      Effect.gen({ self: this }, function* () {
        if (this.#view || this.#destroyed || this.#options.mainWindow.isDestroyed()) return;
        const view = this.#createView();
        this.#view = view;
        yield* overlayCall(() => this.#options.load(view.webContents)).pipe(
          Effect.tapError(() => Effect.sync(() => this.#dropView(view))),
        );
        if (this.#view === view && !view.webContents.isDestroyed()) this.#loaded = true;
        const presentation = this.#presentation;
        if (presentation && this.#loaded) this.#sendPresentation(view, presentation);
      }),
    );
  });

  #createView(): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: this.#options.preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    const contents = view.webContents;
    if (onTilingLinuxDesktop) contents.setZoomMode("isolated");
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, targetUrl) => {
      if (!isTrustedRendererUrl(targetUrl)) event.preventDefault();
    });
    contents.on("before-input-event", (event, input) => {
      if (this.#options.forwardShortcut(input)) event.preventDefault();
    });
    contents.on("render-process-gone", (_event, details) => {
      logger.warn("The browser comment overlay stopped.", { reason: details.reason });
      if (this.#view === view) this.#dropView(view);
    });
    this.#options.mainWindow.contentView.addChildView(view);
    return view;
  }

  #dropView(view: WebContentsView): void {
    const window = this.#options.mainWindow;
    if (this.#view === view) {
      this.#view = null;
      this.#loaded = false;
      this.#focused = false;
      this.#height = INITIAL_HEIGHT;
    }
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
    this.#sync();
  }

  #clear(): void {
    const tabId = this.#presentation?.tabId;
    const kind = this.#presentation?.kind;
    this.#presentation = null;
    this.#location = null;
    this.#floating = false;
    this.#scroll = { x: 0, y: 0 };
    this.#scrollKnown = false;
    if (tabId) {
      if (kind === "preview") this.#options.closePreview(tabId);
      else if (kind === "list") this.#options.closeList(tabId);
      else this.#options.closeCard(tabId);
    }
    if (this.#focused) {
      this.#focused = false;
      if (tabId) this.#options.focusPage(tabId);
    }
    const view = this.#view;
    if (view && this.#loaded && !view.webContents.isDestroyed())
      sendToRenderer(rendererOf(view), IPC_ENDPOINTS.browserComment.presentation, null);
    this.#sync();
  }

  #floatingLocation(): BrowserCommentLocation | null {
    const page = this.#page;
    if (!page) return null;
    const zoom = page.zoomFactor > 0 ? page.zoomFactor : 1;
    return { point: { x: this.#scroll.x + page.bounds.width / zoom, y: this.#scroll.y + 16 / zoom } };
  }

  #maxHeight(): number {
    const page = this.#page;
    if (!page) return BROWSER_COMMENT_LIMITS.height;
    const zoom = page.zoomFactor > 0 ? page.zoomFactor : 1;
    return Math.max(0, Math.min(BROWSER_COMMENT_LIMITS.height, Math.floor((page.bounds.height / zoom) * 0.6)));
  }

  #sendPresentation(view: WebContentsView, presentation: BrowserCommentPresentation): void {
    sendToRenderer(rendererOf(view), IPC_ENDPOINTS.browserComment.presentation, {
      ...presentation,
      maxHeight: this.#maxHeight(),
    });
  }

  #sync(): void {
    const window = this.#options.mainWindow;
    const view = this.#view;
    const page = this.#page;
    const presentation = this.#presentation;
    const location = this.#floating ? this.#floatingLocation() : this.#location;
    const layout =
      !this.#destroyed && presentation && page && this.#options.allowed(presentation.tabId)
        ? presentation.kind === "list"
          ? browserCommentListLayout(page, this.#height)
          : location && this.#scrollKnown
            ? browserCommentLayout(page, location.point, this.#scroll, this.#height)
            : null
        : null;
    const visible = Boolean(layout && view && this.#loaded && !window.isDestroyed());
    const wantsFocus = presentation !== null && presentation.kind !== "preview";
    if (!visible || !view || !layout) {
      if (view && !view.webContents.isDestroyed()) view.setVisible(false);
      if (this.#focused) {
        this.#focused = false;
        if (presentation) this.#options.focusPage(presentation.tabId);
      }
      return;
    }
    view.setBounds(layout);
    view.setVisible(true);
    window.contentView.addChildView(view);
    if (page && view.webContents.getZoomFactor() !== page.zoomFactor) view.webContents.setZoomFactor(page.zoomFactor);
    if (!wantsFocus && this.#focused) {
      this.#focused = false;
      if (presentation) this.#options.focusPage(presentation.tabId);
      return;
    }
    if (wantsFocus && !this.#focused && !window.isDestroyed()) {
      this.#focused = true;
      view.webContents.focus();
    }
  }
}

function rendererOf(view: WebContentsView) {
  return { isDestroyed: () => view.webContents.isDestroyed(), webContents: view.webContents };
}

export function requireBrowserCommentSender(actualId: number, expectedIds: ReadonlySet<number>, name: string): void {
  if (!expectedIds.has(actualId)) throw new Error(`Rejected browser comment IPC request outside the ${name}.`);
}
