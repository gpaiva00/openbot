import { isDeepStrictEqual } from "node:util";
import type {
  BrowserCommentAction,
  BrowserCommentListPresentation,
  BrowserCommentPresentation,
} from "@openbot/contracts/ipc";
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

export type BrowserCommentOverlayView = "card" | "panel";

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
  load: (contents: WebContents, view: BrowserCommentOverlayView) => Promise<void>;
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
  setAccent: (tabId: string, accent: string | null) => void;
}

function intersects(first: Rectangle, second: Rectangle): boolean {
  return (
    first.x < second.x + second.width &&
    first.x + first.width > second.x &&
    first.y < second.y + second.height &&
    first.y + first.height > second.y
  );
}

export function browserCommentLayout(
  page: BrowserMainPage,
  pin: BrowserCommentPoint,
  scroll: BrowserCommentScroll,
  height: number,
  width = BROWSER_COMMENT_WIDTH,
  avoid: Rectangle | null = null,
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
  const gap = Math.round((BROWSER_ANNOTATE_MARKER_SIZE + MARKER_GAP) * zoom);
  const right = pinX + gap;
  const left = pinX - gap - cardWidth;
  const clampX = (value: number) =>
    Math.min(Math.max(value, page.bounds.x), page.bounds.x + page.bounds.width - cardWidth);
  const y = Math.min(Math.max(pinY, page.bounds.y), page.bounds.y + page.bounds.height - cardHeight);
  const rightRect = { x: clampX(right), y, width: cardWidth, height: cardHeight };
  const leftRect = { x: clampX(left), y, width: cardWidth, height: cardHeight };
  if (!avoid) {
    const wantedX = right + cardWidth <= page.bounds.x + page.bounds.width ? right : left;
    return { x: clampX(wantedX), y, width: cardWidth, height: cardHeight };
  }
  if (!intersects(rightRect, avoid)) return rightRect;
  if (!intersects(leftRect, avoid)) return leftRect;
  return { x: clampX(avoid.x - cardWidth - MARKER_GAP), y, width: cardWidth, height: cardHeight };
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

const CARD_ACTIONS: ReadonlySet<BrowserCommentAction["type"]> = new Set([
  "text",
  "submit",
  "cancel",
  "reply",
  "resolve",
  "edit",
  "editReply",
  "removeReply",
  "remove",
  "sendToAgent",
  "sendComment",
  "close",
]);
const PANEL_ACTIONS: ReadonlySet<BrowserCommentAction["type"]> = new Set([
  "select",
  "resolve",
  "edit",
  "remove",
  "panelFilter",
  "sendDrafts",
  "sendToAgent",
  "close",
]);

export function browserCommentActionAllowed(action: BrowserCommentAction, view: BrowserCommentOverlayView): boolean {
  return view === "panel" ? PANEL_ACTIONS.has(action.type) : CARD_ACTIONS.has(action.type);
}

export class BrowserCommentOverlay {
  readonly #options: BrowserCommentOverlayOptions;
  readonly #cardCreation = Semaphore.makeUnsafe(1);
  readonly #panelCreation = Semaphore.makeUnsafe(1);
  #cardView: WebContentsView | null = null;
  #panelView: WebContentsView | null = null;
  #cardLoaded = false;
  #panelLoaded = false;
  #cardPresentation: BrowserCommentPresentation | null = null;
  #panelPresentation: BrowserCommentListPresentation | null = null;
  #location: BrowserCommentLocation | null = null;
  #floating = false;
  #page: BrowserMainPage | null = null;
  #scroll: BrowserCommentScroll = { x: 0, y: 0 };
  #scrollKnown = false;
  #cardHeight = INITIAL_HEIGHT;
  #panelHeight = INITIAL_HEIGHT;
  #modal = false;
  #focusedView: BrowserCommentOverlayView | null = null;
  #destroyed = false;

  constructor(options: BrowserCommentOverlayOptions) {
    this.#options = options;
  }

  get mainRendererIds(): ReadonlySet<number> {
    const window = this.#options.mainWindow;
    return new Set(window.isDestroyed() ? [] : [window.webContents.id]);
  }

  get overlayRendererIds(): ReadonlySet<number> {
    return new Set([...this.cardRendererIds, ...this.panelRendererIds]);
  }

  get cardRendererIds(): ReadonlySet<number> {
    const view = this.#cardView;
    return new Set(view && !view.webContents.isDestroyed() ? [view.webContents.id] : []);
  }

  get panelRendererIds(): ReadonlySet<number> {
    const view = this.#panelView;
    return new Set(view && !view.webContents.isDestroyed() ? [view.webContents.id] : []);
  }

  viewOf(rendererId: number): BrowserCommentOverlayView | null {
    if (this.cardRendererIds.has(rendererId)) return "card";
    if (this.panelRendererIds.has(rendererId)) return "panel";
    return null;
  }

  get presentation(): BrowserCommentPresentation | null {
    const presentation = this.#cardPresentation;
    return presentation ? { ...presentation, maxHeight: this.#maxHeight("card") } : null;
  }

  get panel(): BrowserCommentListPresentation | null {
    const presentation = this.#panelPresentation;
    return presentation ? { ...presentation, maxHeight: this.#maxHeight("panel") } : null;
  }

  readonly publish = Effect.fn("BrowserCommentOverlay.publish")(function* (
    this: BrowserCommentOverlay,
    presentation: BrowserCommentPresentation | null,
  ): Effect.fn.Return<void, BrowserCommentOverlayFailed> {
    if (presentation?.kind === "list") {
      yield* this.publishPanel(presentation);
      return;
    }
    if (this.#destroyed) return;
    if (presentation === null) {
      this.#clearCard();
      return;
    }
    if (!this.#options.allowed(presentation.tabId)) {
      this.#clearCard();
      return;
    }
    if (isDeepStrictEqual(this.#cardPresentation, presentation) && this.#cardView) return;
    const previous = this.#cardPresentation;
    const targetId = browserCommentPresentationId(presentation);
    const preview = presentation.kind === "preview";
    const sameCard =
      previous !== null &&
      previous.tabId === presentation.tabId &&
      browserCommentPresentationId(previous) === targetId &&
      previous.kind !== "preview" &&
      !preview;
    this.#cardPresentation = presentation;
    this.#options.setAccent(presentation.tabId, presentation.accent ?? null);
    this.#floating = presentation.kind === "thread" && presentation.floating === true;
    if (sameCard && this.#cardView) {
      if (this.#cardLoaded) this.#sendPresentation(this.#cardView, presentation, "card");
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
    if (!this.#focusedView && presentation.kind !== "preview") this.#focusedView = null;
    if (!location && !this.#floating) {
      this.#cardPresentation = null;
      if (preview) this.#options.closePreview(presentation.tabId);
      else this.#options.closeCard(presentation.tabId);
      this.#sync();
      return;
    }
    yield* this.#ensureView("card");
    if (!preview && !this.#floating) this.#options.openCard(presentation.tabId, targetId);
    const view = this.#cardView;
    if (view && this.#cardLoaded) this.#sendPresentation(view, presentation, "card");
    this.#sync();
  }).bind(this);

  readonly publishPanel = Effect.fn("BrowserCommentOverlay.publishPanel")(function* (
    this: BrowserCommentOverlay,
    presentation: BrowserCommentListPresentation | null,
  ): Effect.fn.Return<void, BrowserCommentOverlayFailed> {
    if (this.#destroyed) return;
    if (presentation === null) {
      this.#clearPanel();
      return;
    }
    if (!this.#options.allowed(presentation.tabId)) {
      this.#clearPanel();
      return;
    }
    if (isDeepStrictEqual(this.#panelPresentation, presentation) && this.#panelView) return;
    this.#panelPresentation = presentation;
    this.#options.setAccent(presentation.tabId, presentation.accent ?? null);
    if (!this.#cardPresentation) this.#focusedView = null;
    yield* this.#ensureView("panel");
    this.#options.openList(presentation.tabId);
    const view = this.#panelView;
    if (view && this.#panelLoaded) this.#sendPresentation(view, presentation, "panel");
    this.#sync();
  }).bind(this);

  setPage(page: BrowserMainPage | null): void {
    if (this.#destroyed) return;
    this.#page = page;
    this.#sendAll();
    this.#sync();
  }

  setScroll(tabId: string, scroll: BrowserCommentScroll): void {
    if (this.#destroyed || this.#cardPresentation?.tabId !== tabId) return;
    const known = this.#scrollKnown;
    const previous = this.#scroll;
    const previousLocation = this.#location;
    this.#scroll = scroll;
    this.#scrollKnown = true;
    const presentation = this.#cardPresentation;
    let moved = false;
    if (presentation && !this.#floating) {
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

  setModal(modal: boolean): void {
    if (this.#destroyed || this.#modal === modal) return;
    this.#modal = modal;
    this.#sync();
  }

  setHeight(height: number, view: BrowserCommentOverlayView): void {
    if (this.#destroyed || !Number.isFinite(height) || height < 0) return;
    const next = Math.min(Math.round(height), BROWSER_COMMENT_LIMITS.height);
    if (view === "card") {
      if (next === this.#cardHeight) return;
      this.#cardHeight = next;
    } else {
      if (next === this.#panelHeight) return;
      this.#panelHeight = next;
    }
    this.#sync();
  }

  endSession(tabId: string): void {
    if (this.#destroyed) return;
    if (this.#cardPresentation?.tabId === tabId) this.#clearCard();
    if (this.#panelPresentation?.tabId === tabId) this.#clearPanel();
  }

  performAction(action: BrowserCommentAction, view: BrowserCommentOverlayView): void {
    if (this.#destroyed || !browserCommentActionAllowed(action, view)) return;
    sendToRenderer(this.#options.mainWindow, IPC_ENDPOINTS.browserComment.action, action);
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#cardPresentation = null;
    this.#panelPresentation = null;
    this.#location = null;
    this.#floating = false;
    this.#modal = false;
    this.#page = null;
    this.#focusedView = null;
    const card = this.#cardView;
    if (card) this.#dropView(card, "card");
    const panel = this.#panelView;
    if (panel) this.#dropView(panel, "panel");
  }

  readonly #ensureView = Effect.fn("BrowserCommentOverlay.ensureView")(function* (
    this: BrowserCommentOverlay,
    view: BrowserCommentOverlayView,
  ) {
    const creation = view === "card" ? this.#cardCreation : this.#panelCreation;
    yield* creation.withPermit(
      Effect.gen({ self: this }, function* () {
        if (this.#view(view) || this.#destroyed || this.#options.mainWindow.isDestroyed()) return;
        const created = this.#createView(view);
        this.#setView(view, created);
        yield* overlayCall(() => this.#options.load(created.webContents, view)).pipe(
          Effect.tapError(() => Effect.sync(() => this.#dropView(created, view))),
        );
        if (this.#view(view) === created && !created.webContents.isDestroyed()) this.#setLoaded(view, true);
        const presentation = view === "card" ? this.#cardPresentation : this.#panelPresentation;
        if (presentation && this.#loaded(view)) this.#sendPresentation(created, presentation, view);
      }),
    );
  });

  #view(view: BrowserCommentOverlayView): WebContentsView | null {
    return view === "card" ? this.#cardView : this.#panelView;
  }

  #setView(view: BrowserCommentOverlayView, contents: WebContentsView | null): void {
    if (view === "card") this.#cardView = contents;
    else this.#panelView = contents;
  }

  #loaded(view: BrowserCommentOverlayView): boolean {
    return view === "card" ? this.#cardLoaded : this.#panelLoaded;
  }

  #setLoaded(view: BrowserCommentOverlayView, loaded: boolean): void {
    if (view === "card") this.#cardLoaded = loaded;
    else this.#panelLoaded = loaded;
  }

  #createView(view: BrowserCommentOverlayView): WebContentsView {
    const contents = new WebContentsView({
      webPreferences: {
        preload: this.#options.preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    contents.setBackgroundColor("#00000000");
    contents.setVisible(false);
    const webContents = contents.webContents;
    if (onTilingLinuxDesktop) webContents.setZoomMode("isolated");
    webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    webContents.on("will-navigate", (event, targetUrl) => {
      if (!isTrustedRendererUrl(targetUrl)) event.preventDefault();
    });
    webContents.on("before-input-event", (event, input) => {
      if (this.#options.forwardShortcut(input)) event.preventDefault();
    });
    webContents.on("render-process-gone", (_event, details) => {
      logger.warn("The browser comment overlay stopped.", { reason: details.reason, view });
      if (this.#view(view) === contents) this.#dropView(contents, view);
    });
    this.#options.mainWindow.contentView.addChildView(contents);
    return contents;
  }

  #dropView(contents: WebContentsView, view: BrowserCommentOverlayView): void {
    const window = this.#options.mainWindow;
    if (this.#view(view) === contents) {
      this.#setView(view, null);
      this.#setLoaded(view, false);
      if (this.#focusedView === view) this.#focusedView = null;
      if (view === "card") this.#cardHeight = INITIAL_HEIGHT;
      else this.#panelHeight = INITIAL_HEIGHT;
    }
    if (!window.isDestroyed()) window.contentView.removeChildView(contents);
    if (!contents.webContents.isDestroyed()) contents.webContents.close();
    this.#sync();
  }

  #clearCard(): void {
    const tabId = this.#cardPresentation?.tabId;
    const kind = this.#cardPresentation?.kind;
    this.#cardPresentation = null;
    this.#location = null;
    this.#floating = false;
    this.#modal = false;
    this.#scroll = { x: 0, y: 0 };
    this.#scrollKnown = false;
    if (tabId) {
      if (kind === "preview") this.#options.closePreview(tabId);
      else this.#options.closeCard(tabId);
    }
    this.#sendNull(this.#cardView, this.#cardLoaded, "card");
    this.#releaseFocus("card", tabId);
    this.#sync();
  }

  #clearPanel(): void {
    const tabId = this.#panelPresentation?.tabId;
    this.#panelPresentation = null;
    if (tabId) this.#options.closeList(tabId);
    this.#sendNull(this.#panelView, this.#panelLoaded, "panel");
    this.#releaseFocus("panel", tabId);
    this.#sync();
  }

  #sendNull(view: WebContentsView | null, loaded: boolean, overlayView: BrowserCommentOverlayView): void {
    if (view && loaded && !view.webContents.isDestroyed())
      sendToRenderer(
        rendererOf(view),
        overlayView === "panel" ? IPC_ENDPOINTS.browserComment.panel : IPC_ENDPOINTS.browserComment.presentation,
        null,
      );
  }

  #releaseFocus(view: BrowserCommentOverlayView, tabId: string | undefined): void {
    if (this.#focusedView !== view) return;
    this.#focusedView = null;
    if (tabId) this.#options.focusPage(tabId);
  }

  #sendAll(): void {
    const page = this.#page;
    const card = this.#cardPresentation;
    const panel = this.#panelPresentation;
    if (this.#cardView && this.#cardLoaded && card) this.#sendPresentation(this.#cardView, card, "card");
    if (this.#panelView && this.#panelLoaded && panel) this.#sendPresentation(this.#panelView, panel, "panel");
    if (!page) return;
  }

  #floatingLocation(): BrowserCommentLocation | null {
    const page = this.#page;
    if (!page) return null;
    const zoom = page.zoomFactor > 0 ? page.zoomFactor : 1;
    return { point: { x: this.#scroll.x + page.bounds.width / zoom, y: this.#scroll.y + 16 / zoom } };
  }

  #maxHeight(view: BrowserCommentOverlayView): number {
    const page = this.#page;
    if (!page) return BROWSER_COMMENT_LIMITS.height;
    const zoom = page.zoomFactor > 0 ? page.zoomFactor : 1;
    const available =
      view === "panel" ? page.bounds.height / zoom - LIST_MARGIN * 2 : (page.bounds.height / zoom) * 0.6;
    return Math.max(0, Math.min(BROWSER_COMMENT_LIMITS.height, Math.floor(available)));
  }

  #sendPresentation(
    view: WebContentsView,
    presentation: BrowserCommentPresentation,
    overlayView: BrowserCommentOverlayView,
  ): void {
    sendToRenderer(
      rendererOf(view),
      overlayView === "panel" ? IPC_ENDPOINTS.browserComment.panel : IPC_ENDPOINTS.browserComment.presentation,
      { ...presentation, maxHeight: this.#maxHeight(overlayView) },
    );
  }

  #sync(): void {
    const window = this.#options.mainWindow;
    const page = this.#page;
    const card = this.#cardPresentation;
    const panel = this.#panelPresentation;
    const allowedCard = !this.#destroyed && card !== null && page !== null && this.#options.allowed(card.tabId);
    const allowedPanel = !this.#destroyed && panel !== null && page !== null && this.#options.allowed(panel.tabId);
    const panelLayout = allowedPanel && panel ? browserCommentListLayout(page, this.#panelHeight) : null;
    const location = this.#floating ? this.#floatingLocation() : this.#location;
    const cardLayout =
      allowedCard && card && card.kind !== "list"
        ? location && this.#scrollKnown
          ? browserCommentLayout(
              page,
              location.point,
              this.#scroll,
              this.#cardHeight,
              BROWSER_COMMENT_WIDTH,
              panelLayout,
            )
          : null
        : null;
    const fullPageCard = this.#modal && card && card.kind !== "list" && page ? { ...page.bounds } : cardLayout;
    this.#syncView("card", fullPageCard, window);
    this.#syncView("panel", panelLayout, window);
  }

  #syncView(view: BrowserCommentOverlayView, layout: Rectangle | null, window: BrowserWindow): void {
    const contents = this.#view(view);
    const visible = Boolean(layout && contents && this.#loaded(view) && !window.isDestroyed());
    if (!visible || !contents || !layout) {
      if (contents && !contents.webContents.isDestroyed()) contents.setVisible(false);
      this.#releaseFocus(view, this.#cardPresentation?.tabId ?? this.#panelPresentation?.tabId);
      return;
    }
    if (contents.webContents.isDestroyed()) return;
    contents.setBounds(layout);
    contents.setVisible(true);
    window.contentView.addChildView(contents);
    const page = this.#page;
    if (page && contents.webContents.getZoomFactor() !== page.zoomFactor)
      contents.webContents.setZoomFactor(page.zoomFactor);
    const wantsFocus =
      view === "card"
        ? this.#cardPresentation !== null && this.#cardPresentation.kind !== "preview"
        : this.#panelPresentation !== null && this.#cardPresentation === null;
    if (wantsFocus && this.#focusedView !== view && !window.isDestroyed()) {
      this.#focusedView = view;
      contents.webContents.focus();
    }
  }
}

function rendererOf(view: WebContentsView) {
  return { isDestroyed: () => view.webContents.isDestroyed(), webContents: view.webContents };
}

export function requireBrowserCommentSender(actualId: number, expectedIds: ReadonlySet<number>, name: string): void {
  if (!expectedIds.has(actualId)) throw new Error(`Rejected browser comment IPC request outside the ${name}.`);
}
