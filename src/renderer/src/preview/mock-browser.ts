import type {
  AgentEvent,
  BrowserAnnotateChange,
  BrowserAnnotateEnded,
  BrowserAnnotatePin,
  BrowserControlState,
  BrowserLiveViewEvent,
  BrowserOpenInput,
  BrowserPictureInPictureEvent,
  BrowserPreview,
  BrowserTab,
  BrowserWindowEvent,
  BrowserWindowModel,
  OpenBotDesktopApi,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import browserTakeoverPreviewUrl from "../../stories/assets/browser-takeover-preview.svg";
import { STORY_BROWSER_CONTROL, STORY_BROWSER_TABS } from "./fixtures";
import { clone, type Listener, type MockRuntime } from "./mock-support";

const ANNOTATE_IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAD0lEQVR42mP4jwYYSBcAAHg8P8HhlZXvAAAAAElFTkSuQmCC";

export interface MockBrowserOptions {
  browserTabs?: BrowserTab[];
  browserControlState?: BrowserControlState;
  browserPreview?: BrowserPreview | null;
  browserPreviews?: Record<string, BrowserPreview | null>;
}

export function createMockBrowser(
  options: MockBrowserOptions,
  { emit }: MockRuntime,
  emitAgentEvent: (event: AgentEvent) => void,
) {
  let browserTabs = clone(options.browserTabs ?? STORY_BROWSER_TABS);
  let activeBrowserTabId = browserTabs.at(-1)?.id ?? null;
  const browserControlState = clone(options.browserControlState ?? STORY_BROWSER_CONTROL);
  const browserPreview =
    options.browserPreview === undefined
      ? { dataUrl: browserTakeoverPreviewUrl, width: 960, height: 600 }
      : options.browserPreview;
  const browserDisplayListeners = new Set<Listener<{ tabs: BrowserTab[]; activeTabId: string | null }>>();
  const browserLiveViewListeners = new Set<Listener<BrowserLiveViewEvent>>();
  const browserPictureInPictureListeners = new Set<Listener<BrowserPictureInPictureEvent>>();
  const browserWindowListeners = new Set<Listener<BrowserWindowEvent>>();
  const browserWindowModelListeners = new Set<Listener<BrowserWindowModel>>();
  const browserAnnotateListeners = new Set<Listener<BrowserAnnotateChange>>();
  const browserAnnotateEndedListeners = new Set<Listener<BrowserAnnotateEnded>>();
  let browserWindowModel: BrowserWindowModel | null = null;
  const annotationPins = new Map<string, BrowserAnnotatePin[]>();

  const setUserControl = (tabId: string, held: boolean) => {
    browserTabs = browserTabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      const { userControl: _, ...rest } = tab;
      return held ? { ...rest, userControl: true } : rest;
    });
    emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: activeBrowserTabId });
    emitAgentEvent({ type: "browser-changed", tabs: browserTabs, activeTabId: activeBrowserTabId });
  };

  const browser: OpenBotDesktopApi["browser"] = {
    open: async (input: BrowserOpenInput) => {
      const tab: BrowserTab = {
        id: `browser-tab-${browserTabs.length + 1}`,
        title: input.url,
        url: input.url,
        loading: false,
        ownerThreadId: input.ownerThreadId ?? null,
        ownerAgentId: input.ownerAgentId ?? null,
        environment: {
          viewport: { mode: "fill", width: 1200, height: 800, deviceScaleFactor: 1, preset: null },
          colorScheme: "system",
          reducedMotion: false,
        },
        recording: false,
        diagnosticErrorCount: 0,
      };
      browserTabs = [...browserTabs, tab];
      activeBrowserTabId = tab.id;
      emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: tab.id });
      emitAgentEvent({ type: "browser-changed", tabs: browserTabs, activeTabId: tab.id });
      return clone(tab);
    },
    activate: async (tabId) => {
      activeBrowserTabId = tabId;
      emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: activeBrowserTabId });
      emitAgentEvent({ type: "browser-changed", tabs: browserTabs, activeTabId: activeBrowserTabId });
    },
    navigate: async (input) => {
      if (!("url" in input)) return;
      browserTabs = browserTabs.map((tab) =>
        tab.id === input.tabId ? { ...tab, url: input.url, title: input.url } : tab,
      );
      emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: activeBrowserTabId });
      emitAgentEvent({ type: "browser-changed", tabs: browserTabs, activeTabId: activeBrowserTabId });
    },
    reload: async () => undefined,
    stop: async () => undefined,
    answerPermission: async ({ tabId, requestId }) => {
      browserTabs = browserTabs.map((tab) => {
        if (tab.id !== tabId || tab.permissionRequest?.id !== requestId) return tab;
        const { permissionRequest: _, ...rest } = tab;
        return rest;
      });
      emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: activeBrowserTabId });
      emitAgentEvent({ type: "browser-changed", tabs: browserTabs, activeTabId: activeBrowserTabId });
    },
    takeControl: async (tabId) => setUserControl(tabId, true),
    releaseControl: async (tabId) => setUserControl(tabId, false),
    startTeach: async (tabId) => setUserControl(tabId, true),
    startAnnotate: async (tabId) => {
      setUserControl(tabId, true);
      const pins = [
        { id: `${tabId}-pin-1`, x: 320, y: 180, role: "button", name: "Search" },
        { id: `${tabId}-pin-2`, x: 480, y: 540, role: "textbox", name: "Email" },
      ];
      annotationPins.set(tabId, pins);
      emit(browserAnnotateListeners, { tabId, pins: clone(pins), pinId: null });
    },
    onAnnotateChanged: (listener) => {
      browserAnnotateListeners.add(listener);
      return () => browserAnnotateListeners.delete(listener);
    },
    onAnnotateHover: () => () => {},
    onAnnotatePaused: () => () => {},
    onAnnotateListClosed: () => () => {},
    onAnnotateEnded: (listener) => {
      browserAnnotateEndedListeners.add(listener);
      return () => browserAnnotateEndedListeners.delete(listener);
    },
    scrollToAnnotateComment: async () => undefined,
    hoverAnnotateComment: async () => null,
    listAnnotatePins: async (tabId) => clone(annotationPins.get(tabId) ?? []),
    listAnnotateState: async (tabId) => ({
      pins: clone(annotationPins.get(tabId) ?? []),
      comments: clone(annotationPins.get(tabId) ?? []).map((pin) => ({ id: pin.id })),
    }),
    removeAnnotatePin: async ({ tabId, pinId }) => {
      const pins = (annotationPins.get(tabId) ?? []).filter((pin) => pin.id !== pinId);
      annotationPins.set(tabId, pins);
      emit(browserAnnotateListeners, { tabId, pins: clone(pins), pinId: null });
      return clone(pins);
    },
    captureAnnotate: async ({ tabId }) => {
      const tab = browserTabs.find((entry) => entry.id === tabId);
      return tab && URL.canParse(tab.url) ? ANNOTATE_IMAGE : null;
    },
    clearAnnotateReplyDots: async () => undefined,
    stopAnnotate: async ({ tabId, save }) => {
      const pins = annotationPins.get(tabId) ?? [];
      annotationPins.delete(tabId);
      emit(browserAnnotateListeners, { tabId, pins: [], pinId: null });
      emit(browserAnnotateEndedListeners, { tabId });
      setUserControl(tabId, false);
      const tab = browserTabs.find((entry) => entry.id === tabId);
      if (!save || !tab || !URL.canParse(tab.url)) return { page: null, pins: [], image: null };
      const url = new URL(tab.url);
      if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
        return { page: null, pins: [], image: null };
      }
      url.username = "";
      url.password = "";
      url.search = "";
      url.hash = "";
      return { page: url.href, pins: clone(pins), image: ANNOTATE_IMAGE };
    },
    stopTeach: async ({ tabId, save }) => {
      const tab = browserTabs.find((entry) => entry.id === tabId);
      setUserControl(tabId, false);
      if (!save || !tab || !URL.canParse(tab.url)) return [];
      const { hostname: host, pathname: path } = new URL(tab.url);
      return [
        { kind: "page", host, path, title: tab.title },
        { kind: "click", host, path, role: "button", name: "Search" },
      ];
    },
    close: async (tabId) => {
      const closedTab = browserTabs.find((tab) => tab.id === tabId);
      const closedIds = new Set([tabId]);
      for (const tab of browserTabs) {
        if (tab.openerTabId && closedIds.has(tab.openerTabId)) closedIds.add(tab.id);
      }
      browserTabs = browserTabs.filter((tab) => !closedIds.has(tab.id));
      if (activeBrowserTabId && closedIds.has(activeBrowserTabId)) {
        activeBrowserTabId =
          browserTabs.find((tab) => tab.id === closedTab?.openerTabId)?.id ?? browserTabs[0]?.id ?? null;
      }
      emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: activeBrowserTabId });
      emitAgentEvent({
        type: "browser-changed",
        tabs: browserTabs,
        activeTabId: activeBrowserTabId,
      });
    },
    listTabs: async () => clone(browserTabs),
    getDisplayState: async () => ({ tabs: clone(browserTabs), activeTabId: activeBrowserTabId }),
    getControlState: async () => clone(browserControlState),
    capturePreview: async (tabId) => {
      const preview = options.browserPreviews?.[tabId] === undefined ? browserPreview : options.browserPreviews[tabId];
      if (!preview) throw new Error("Browser preview is unavailable.");
      return clone(preview);
    },
    setVisible: async () => undefined,
    startLiveView: async (tabId) => {
      emit(browserLiveViewListeners, { type: "stopped", tabId, reason: "The preview has no host to watch." });
    },
    stopLiveView: async () => undefined,
    sendLiveViewInput: async () => undefined,
    onLiveViewEvent: (listener) => {
      browserLiveViewListeners.add(listener);
      return () => browserLiveViewListeners.delete(listener);
    },
    onDisplayState: (listener) => {
      browserDisplayListeners.add(listener);
      return () => browserDisplayListeners.delete(listener);
    },
    openPictureInPicture: async (bounds) => bounds ?? { x: 16, y: 16, width: 420, height: 300 },
    closePictureInPicture: async () => undefined,
    openLocalSignIn: async () => ({ signedIn: false }),
    finishLocalSignIn: async ({ send }) => (send ? { cookies: 12, signedIn: true } : null),
    answerHttpSignIn: async ({ tabId }) => {
      if (!browserTabs.some((tab) => tab.id === tabId && tab.httpSignIn))
        throw new Error(sourceText("error.backend.browserHttpSignInInactive"));
      browserTabs = browserTabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const { httpSignIn: _signIn, ...rest } = tab;
        return rest;
      });
      emit(browserDisplayListeners, { tabs: browserTabs, activeTabId: activeBrowserTabId });
      emitAgentEvent({ type: "browser-changed", tabs: browserTabs, activeTabId: activeBrowserTabId });
    },
    dockPictureInPicture: async () => {
      emit(browserPictureInPictureListeners, { type: "dock" });
    },
    hidePictureInPicture: async () => {
      emit(browserPictureInPictureListeners, { type: "hide" });
    },
    onPictureInPictureEvent: (listener) => {
      browserPictureInPictureListeners.add(listener);
      return () => browserPictureInPictureListeners.delete(listener);
    },
    openWindow: async (bounds) => bounds ?? { x: 0, y: 0, width: 1200, height: 820 },
    closeWindow: async () => undefined,
    focusWindow: async () => undefined,
    dockWindow: async () => {
      emit(browserWindowListeners, { type: "dock" });
    },
    publishWindowModel: async (model) => {
      browserWindowModel = clone(model);
      emit(browserWindowModelListeners, clone(model));
    },
    getWindowModel: async () => (browserWindowModel ? clone(browserWindowModel) : null),
    sendWindowAction: async (action) => {
      emit(browserWindowListeners, { type: "action", action });
    },
    onWindowModel: (listener) => {
      browserWindowModelListeners.add(listener);
      return () => browserWindowModelListeners.delete(listener);
    },
    onWindowEvent: (listener) => {
      browserWindowListeners.add(listener);
      return () => browserWindowListeners.delete(listener);
    },
  };

  return {
    browser,
    dispose: () => {
      browserDisplayListeners.clear();
      browserLiveViewListeners.clear();
      browserPictureInPictureListeners.clear();
      browserWindowListeners.clear();
      browserWindowModelListeners.clear();
      browserAnnotateListeners.clear();
    },
  };
}
