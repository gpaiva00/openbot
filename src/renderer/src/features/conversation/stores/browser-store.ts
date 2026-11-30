import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type {
  BrowserAnnotateComment,
  BrowserAnnotateHover,
  BrowserAnnotatePin,
  BrowserCommentAction,
  BrowserCommentAuthor,
  BrowserCommentAvatar,
  BrowserCommentListPresentation,
  BrowserCommentPresentation,
  BrowserPreview,
  BrowserTab,
  BrowserTeachStep,
  PageComment,
  PageCommentReply,
} from "@openbot/contracts/ipc";
import { BROWSER_COMMENT_LIMITS } from "@openbot/contracts/ipc";
import { BROWSER_TEACH_CAPABILITY } from "@openbot/contracts/team-protocol/browser-teach-v1";
import { BROWSER_USER_CONTROL_CAPABILITY } from "@openbot/contracts/team-protocol/browser-user-control-v1";
import { TEAM_BROWSER_NAVIGATION_CAPABILITY } from "@openbot/contracts/team-protocol/current";
import { PAGE_COMMENTS_CAPABILITY } from "@openbot/contracts/team-protocol/page-comments-v1";
import type { AppTextKey, AppTranslate } from "@openbot/i18n";
import { classifyFailure } from "@openbot/telemetry";
import { toast } from "@openbot/ui";
import type { AgentProfile } from "@openbot/ui/data";
import { browserCommentMarkerContains } from "@openbot/ui/features/browser/browser-comment-layout";
import type { BrowserCommentRow } from "@openbot/ui/features/browser/browser-full-view-types";
import { BROWSER_NEW_TAB_URL, browserAddressUrl } from "@openbot/ui/features/browser/browser-suggestions";
import { MAIN_THREAD_ID } from "@openbot/ui/features/conversation/threads/thread-types";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import { actionToast } from "../../../action-toast";
import { desktopAnalytics } from "../../../analytics";
import {
  newestBrowserControlSession,
  ownsBrowserTab,
  browserControlForTab as sharedBrowserControlForTab,
} from "../../browser/browser-window-model";
import { answerLocationRequest } from "../../browser/device-location";
import { serverRoleCanAdminister, serverSupportsCapability } from "../../servers/server-capabilities";
import { browserCommentFiles, pageCommentNumber } from "../browser-annotate-message";
import { commentNeedsNavigation, commentSelectionState } from "../browser-comment-state";
import {
  type BrowserCommentPortal,
  type BrowserCommentStateSnapshot,
  type BrowserCommentsPort,
  browserCommentsPort,
} from "../browser-comments-port";
import { conversationPort } from "../conversation-port";
import { conversationRuntime } from "../conversation-runtime";
import type { ConversationProps, ConversationTarget, RightPanelMode } from "../conversation-types";
import type { SendReceipt } from "./composer-actions";

export interface BrowserTakeoverPreviewState {
  status: "idle" | "loading" | "ready" | "failed";
  preview: BrowserPreview | null;
}

export interface BrowserTakeoverResolutionState {
  decision: "complete" | "cancel";
  tab: BrowserTab | undefined;
  preview: BrowserPreview | null;
  previewStatus: BrowserTakeoverPreviewState["status"];
  messageMarker: string | null;
  signInBlocked?: { server: string; signingIn: boolean } | undefined;
}

export interface LocalSignIn {
  tabId: string;
  url: string;
  site: string;
  windowOpen: boolean;
  pending: boolean;
  error?: string | undefined;
}

function webHost(url: string | undefined): string | null {
  if (!url || !/^https?:\/\//iu.test(url)) return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

const LOOPBACK_HOST = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/iu;

function returnsToBrowserComputer(redirect: string): boolean {
  if (!URL.canParse(redirect)) return false;
  const { protocol, hostname } = new URL(redirect);
  return !/^https?:$/iu.test(protocol) || LOOPBACK_HOST.test(hostname);
}

function isLoopbackOAuthPage(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const redirect = new URL(url).searchParams.get("redirect_uri");
  return redirect !== null && returnsToBrowserComputer(redirect);
}

const BROWSER_COMMENT_POLL_INTERVAL_MS = 500;
let lastCommentSendChoice = true;
let lastCommentPanelScope: "page" | "all" = "page";
let lastCommentPanelIncludeResolved = false;

function annotatePageShown(url: string | undefined): boolean {
  if (!url || !URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return (protocol === "http:" || protocol === "https:") && hostname.length > 0;
}

function annotateTargetLabel(t: AppTranslate, pin: BrowserAnnotatePin): string {
  return pin.role !== undefined && pin.name !== undefined
    ? t("browser.annotate.pin.target", { role: pin.role, name: pin.name })
    : pin.role !== undefined
      ? t("browser.annotate.pin.role", { role: pin.role })
      : pin.name !== undefined
        ? t("browser.annotate.pin.name", { name: pin.name })
        : t("browser.annotate.pin.spot");
}

function annotatePinLabel(t: AppTranslate, pin: BrowserAnnotatePin): string {
  const target = annotateTargetLabel(t, pin);
  const label = pin.context ? t("browser.comment.context", { context: pin.context, target }) : target;
  return label.slice(0, BROWSER_COMMENT_LIMITS.label);
}

function canonicalBrowserUrl(url: string): string {
  try {
    return new URL(url).toString();
  } catch {
    return url;
  }
}

interface BrowserPanels {
  activeRightPanel: () => RightPanelMode;
  paneShown: (pane: "browser") => boolean;
  setActiveRightPanel: (mode: RightPanelMode, agentId?: string) => void;
  reattachBrowserWindow: () => void;
  closeBrowserPane: () => void;
  dropBrowserPane: () => void;
}

export interface BrowserStoreDeps {
  props: ConversationProps;
  browserOpenRequests: Map<
    string,
    {
      promise: Promise<BrowserTab | undefined>;
      serverId: string;
      agentId: string | null;
      url: string;
      existingTabIds: Set<string>;
    }
  >;
  browserAddress: () => string;
  setBrowserAddress: (address: string) => void;
  takeoverPageRequest: () => { agentId: string; tabId: string } | null;
  setTakeoverPageRequest: (request: null) => void;
  setComposerError: (error: string | null, targetOverride?: ConversationTarget, cause?: unknown) => void;
  browserWindowOpen: () => boolean;
  sendPageCommentFiles: (
    body: string,
    files: readonly File[],
    receipt: SendReceipt,
    target: ConversationTarget,
  ) => Promise<boolean>;
  panels: BrowserPanels;
}

export function createBrowserStore(deps: BrowserStoreDeps) {
  const browserInteractionAvailable = createMemo(
    () => deps.props.browserEnabled !== false && !deps.props.browserVisibilitySuspended,
  );
  const browserSidebarOpen = () => browserInteractionAvailable() && deps.panels.paneShown("browser");
  const browserExpandedOpen = () =>
    browserInteractionAvailable() && deps.panels.activeRightPanel() === "browser-expanded";
  const browserPipOpen = () => browserInteractionAvailable() && deps.panels.activeRightPanel() === "browser-pip";
  const screenOpen = () => browserSidebarOpen() || browserExpandedOpen() || browserPipOpen();
  const allBrowserTabs = createMemo(() => (deps.props.browserEnabled === false ? [] : deps.props.browserTabs));
  const tabsOwnedBy = (agent: Pick<AgentProfile, "id" | "threadId">) =>
    allBrowserTabs().filter((tab) => ownsBrowserTab(agent, tab));
  const browserTabOwner = (tab: BrowserTab) => deps.props.agents.find((agent) => ownsBrowserTab(agent, tab));
  const channel = untrack(() => deps.props.channel);
  const viewId = () => deps.props.agent?.id ?? channel?.id ?? null;
  const viewOwner = () => ({ agentId: deps.props.agent?.id ?? null, threadId: deps.props.agent?.threadId ?? null });
  const browserTabs = createMemo(() => {
    const agent = deps.props.agent;
    if (agent) return tabsOwnedBy(agent);
    if (!channel) return [];
    const threadIds = channel.memberThreadIds();
    return allBrowserTabs().filter((tab) => tab.ownerThreadId !== null && threadIds.has(tab.ownerThreadId));
  });
  const closingBrowserTabIds = new Set<string>();
  createEffect(
    () => new Set(allBrowserTabs().map((tab) => tab.id)),
    (visibleTabIds) => {
      for (const tabId of closingBrowserTabIds) {
        if (!visibleTabIds.has(tabId)) closingBrowserTabIds.delete(tabId);
      }
    },
  );
  createEffect(
    () => browserTabs().map((tab) => ({ id: tab.id, url: tab.url })),
    (tabs) => {
      const serverId = untrack(() => deps.props.server?.id ?? "local");
      const agentId = untrack(viewId);
      for (const [requestKey, request] of deps.browserOpenRequests) {
        if (request.serverId !== serverId || request.agentId !== agentId) continue;
        const appearedTab = tabs.find(
          (tab) => canonicalBrowserUrl(tab.url) === request.url && !request.existingTabIds.has(tab.id),
        );
        if (!appearedTab) continue;
        deps.browserOpenRequests.delete(requestKey);
        deps.props.onNoticeBrowserTabs?.([appearedTab.id]);
      }
    },
  );
  const lastShownTabs = new Map<string, { id: string; index: number }>();
  const activeBrowserTab = createMemo(() => {
    const tabs = browserTabs();
    const agentId = viewId();
    const shownIndex = tabs.findIndex((tab) => tab.id === deps.props.activeBrowserTabId);
    const shown = tabs[shownIndex];
    if (shown) {
      if (agentId) lastShownTabs.set(agentId, { id: shown.id, index: shownIndex });
      return shown;
    }
    const lastShown = agentId ? lastShownTabs.get(agentId) : undefined;
    if (!lastShown) return tabs.find((tab) => tab.id === deps.props.browserTakeover?.tabId) ?? tabs[0];
    return tabs.find((tab) => tab.id === lastShown.id) ?? tabs[lastShown.index] ?? tabs[lastShown.index - 1] ?? tabs[0];
  });
  const browserTakeoverTab = createMemo(() => {
    const tabId = deps.props.browserTakeover?.tabId;
    return tabId ? allBrowserTabs().find((tab) => tab.id === tabId) : undefined;
  });
  const [browserTakeoverPreview, setBrowserTakeoverPreview] = createSignal<BrowserTakeoverPreviewState>({
    status: "idle",
    preview: null,
  });
  let browserTakeoverPreviewKey: string | null = null;
  let browserTakeoverPreviewGeneration = 0;
  createEffect(
    () => ({
      request: deps.props.browserTakeover,
      suspended: deps.props.browserVisibilitySuspended,
    }),
    ({ request, suspended }) => {
      if (!request || request.secret || suspended) {
        browserTakeoverPreviewKey = null;
        browserTakeoverPreviewGeneration += 1;
        setBrowserTakeoverPreview({ status: "idle", preview: null });
        return;
      }

      const requestKey = String(request.requestId);
      if (browserTakeoverPreviewKey === requestKey) return;

      browserTakeoverPreviewKey = requestKey;
      const generation = ++browserTakeoverPreviewGeneration;
      setBrowserTakeoverPreview({ status: "loading", preview: null });
      void conversationRuntime(deps.props)
        .browser.capturePreview(request.tabId)
        .then((preview) => {
          if (browserTakeoverPreviewGeneration !== generation) return;
          setBrowserTakeoverPreview({ status: "ready", preview });
        })
        .catch(() => {
          if (browserTakeoverPreviewGeneration !== generation) return;
          setBrowserTakeoverPreview({ status: "failed", preview: null });
        });
    },
  );
  const latestMessageMarker = createMemo(() => {
    const threads = deps.props.threads;
    if (threads?.open !== undefined)
      return `thread:${threads.open?.id ?? "new"}:${threads.conversation?.revision ?? 0}`;
    const message = deps.props.messages.at(-1);
    return message
      ? `${message.id}:${message.body.length}:${message.streaming === true ? "streaming" : "settled"}`
      : null;
  });
  const [browserTakeoverResolution, setBrowserTakeoverResolution] = createSignal<BrowserTakeoverResolutionState | null>(
    null,
  );
  createEffect(
    () => deps.props.browserTakeover?.requestId,
    (requestId) => {
      if (requestId !== undefined) setBrowserTakeoverResolution(null);
    },
  );
  createEffect(latestMessageMarker, (messageMarker) => {
    const resolution = untrack(browserTakeoverResolution);
    if (resolution && resolution.messageMarker !== messageMarker) setBrowserTakeoverResolution(null);
  });
  let takeoverFullViewTabId: string | null = null;
  createEffect(
    () => deps.panels.activeRightPanel() === "browser-expanded",
    (expanded) => {
      if (!expanded) takeoverFullViewTabId = null;
    },
  );
  const respondToBrowserTakeover = async (decision: "complete" | "cancel") => {
    const request = deps.props.browserTakeover;
    if (!request) return false;
    const resolution = {
      decision,
      tab: browserTakeoverTab(),
      preview: browserTakeoverPreview().preview,
      previewStatus: browserTakeoverPreview().status,
      messageMarker: latestMessageMarker(),
      signInBlocked: blockedTakeoverSignIn(),
    } satisfies BrowserTakeoverResolutionState;
    const sideThread = request.threadId === deps.props.threads?.open?.threadId;
    const completed = await deps.props.onRespondToBrowserTakeover(
      decision,
      sideThread
        ? {
            onError: (error) => {
              const { t, errorMessage } = currentText();
              actionToast.error(errorMessage(error, t("app.errorStatus.browserTakeover")), {
                report: { operation: "turn", source: "action", cause_code: classifyFailure(error) },
              });
            },
          }
        : undefined,
    );
    if (completed && latestMessageMarker() === resolution.messageMarker) setBrowserTakeoverResolution(resolution);
    if (
      completed &&
      takeoverFullViewTabId === request.tabId &&
      activeBrowserTab()?.id === request.tabId &&
      deps.panels.activeRightPanel() === "browser-expanded"
    )
      deps.panels.setActiveRightPanel("browser");
    return completed;
  };
  let previousBrowserTabs: { owner: string; count: number } = { owner: "", count: 0 };
  createEffect(
    () => ({
      owner: `${deps.props.server?.id ?? "local"}:${deps.props.agent?.id ?? ""}`,
      count: browserTabs().length,
      enabled: deps.props.browserEnabled !== false,
    }),
    ({ owner, count, enabled }) => {
      const previous = previousBrowserTabs;
      previousBrowserTabs = { owner, count };
      if (!enabled || previous.owner !== owner || previous.count === 0 || count > 0) return;
      const mode = untrack(deps.panels.activeRightPanel);
      if (untrack(() => deps.panels.paneShown("browser")) || mode === "browser-expanded" || mode === "browser-pip")
        untrack(deps.panels.closeBrowserPane);
      else untrack(deps.panels.dropBrowserPane);
    },
  );

  function openBrowserTakeoverTab(tab = browserTakeoverTab()) {
    if (!tab) return;
    if (browserTabs().some((entry) => entry.id === tab.id)) {
      if (deps.props.activeBrowserTabId !== tab.id) activateBrowserTab(tab.id);
      deps.panels.setActiveRightPanel("browser-expanded");
      takeoverFullViewTabId = tab.id;
      return;
    }
    const owner = browserTabOwner(tab);
    if (owner && showTabInAgentChat(tab, owner.id)) deps.props.onSelectAgent(owner.id);
  }

  function showTabInAgentChat(tab: BrowserTab, agentId: string): boolean {
    if (!browserInteractionAvailable() || closingBrowserTabIds.has(tab.id)) return false;
    deps.props.onActivateBrowserTab(tab.id);
    deps.panels.setActiveRightPanel("browser-expanded", agentId);
    return true;
  }

  function openWaitingAgent(agentId: string) {
    const wait = deps.props.agentWaits?.[agentId];
    const tabId =
      wait?.kind === "waiting" && wait.reason === "takeover" ? deps.props.agentTakeoverTabIds?.[agentId] : undefined;
    const tab = tabId ? allBrowserTabs().find((entry) => entry.id === tabId) : undefined;
    if (tab) showTabInAgentChat(tab, agentId);
    deps.props.onSelectAgent(agentId, MAIN_THREAD_ID);
  }

  const unseenBrowserTabs = createMemo(() => {
    const agent = deps.props.agent;
    const noticed = deps.props.noticedBrowserTabIds;
    if (!agent || channel || !noticed || deps.props.browserVisibilitySuspended) return [];
    return deps.props.browserTabs.filter(
      (tab) => ownsBrowserTab(agent, tab) && !noticed.has(tab.id) && !closingBrowserTabIds.has(tab.id),
    );
  });
  function noticeBrowserTabs() {
    const tabIds = untrack(unseenBrowserTabs).map((tab) => tab.id);
    if (tabIds.length > 0) deps.props.onNoticeBrowserTabs?.(tabIds);
  }
  const browserShown = () => screenOpen() || (deps.browserWindowOpen() && deps.props.browserEnabled !== false);
  createEffect(
    () => (browserShown() ? unseenBrowserTabs().length : 0),
    (unseenShown) => {
      if (unseenShown > 0) noticeBrowserTabs();
    },
  );
  createEffect(
    () => deps.props.browserTakeover?.tabId,
    (tabId) => {
      if (tabId) deps.props.onNoticeBrowserTabs?.([tabId]);
    },
  );
  const browserTabNotice = createMemo(() => {
    const tabs = unseenBrowserTabs();
    const newest = tabs.at(-1);
    if (!newest || browserShown() || deps.props.browserTakeover) return undefined;
    return { tab: newest, count: tabs.length };
  });

  const canOpenBrowserTakeoverTab = () => {
    const tab = browserTakeoverTab();
    if (!tab) return false;
    if (browserTabs().some((entry) => entry.id === tab.id)) return true;
    return browserTabOwner(tab) !== undefined && browserInteractionAvailable() && !closingBrowserTabIds.has(tab.id);
  };

  const [localSignIn, setLocalSignIn] = createSignal<LocalSignIn | null>(null);
  const canSendLocalSignIn = (tab: BrowserTab | undefined) =>
    !deps.props.runtime &&
    deps.props.server?.kind === "remote" &&
    serverSupportsCapability(deps.props.server, "browser-sign-in") &&
    webHost(tab?.url) !== null;

  const canSignInLocally = (tab: BrowserTab | undefined) =>
    canSendLocalSignIn(tab) && !isLoopbackOAuthPage(tab?.url ?? "");

  const canSignInTakeoverLocally = () => {
    const tab = browserTakeoverTab();
    if (tab === undefined || !browserTabs().some((entry) => entry.id === tab.id)) return false;
    return deps.props.browserTakeover?.reason === "sign-in-blocked" ? canSendLocalSignIn(tab) : canSignInLocally(tab);
  };

  const takeoverNeedsDesktopSignIn = () =>
    deps.props.runtime !== undefined && deps.props.browserTakeover?.reason === "sign-in-blocked";

  function blockedTakeoverSignIn() {
    const tab = browserTakeoverTab();
    if (deps.props.browserTakeover?.reason !== "sign-in-blocked" || !tab || !canSignInTakeoverLocally())
      return undefined;
    return { server: deps.props.server?.name ?? "", signingIn: localSignIn()?.tabId === tab.id };
  }

  createEffect(
    () => {
      const request = deps.takeoverPageRequest();
      if (!request || request.agentId !== deps.props.agent?.id) return undefined;
      const tab = browserTabs().find((entry) => entry.id === request.tabId);
      if (!tab) return undefined;
      const signInFromCard = deps.props.browserTakeover?.tabId === tab.id && blockedTakeoverSignIn() !== undefined;
      return { tab, signInFromCard };
    },
    (target) => {
      if (!target) return;
      deps.setTakeoverPageRequest(null);
      if (!target.signInFromCard) {
        untrack(() => openBrowserTakeoverTab(target.tab));
        return;
      }
      if (untrack(deps.panels.activeRightPanel) === "browser-expanded") deps.panels.setActiveRightPanel("browser");
    },
  );

  function updateLocalSignIn(tabId: string, change: Partial<LocalSignIn>) {
    setLocalSignIn((current) => (current?.tabId === tabId ? { ...current, ...change } : current));
  }

  function openLocalSignInWindow(tabId: string, url: string) {
    updateLocalSignIn(tabId, { windowOpen: true, error: undefined });
    waitForLocalSignIn(tabId, url);
  }

  function waitForLocalSignIn(tabId: string, url: string) {
    conversationPort()
      .browser.openLocalSignIn({ tabId, url })
      .then(
        ({ signedIn }) => {
          if (!signedIn) updateLocalSignIn(tabId, { windowOpen: false });
          else if (localSignIn()?.tabId === tabId) void finishLocalSignIn(true);
        },
        (error: unknown) =>
          updateLocalSignIn(tabId, {
            windowOpen: false,
            error: currentText().errorMessage(error, currentText().t("browser.signIn.failed")),
          }),
      );
  }

  function startLocalSignIn(tabId: string) {
    const tab = allBrowserTabs().find((entry) => entry.id === tabId);
    const site = webHost(tab?.url);
    if (!tab || !site) return;
    setLocalSignIn({ tabId, url: tab.url, site, windowOpen: true, pending: false });
    openLocalSignInWindow(tabId, tab.url);
  }

  function signInTakeoverTabLocally() {
    const tab = browserTakeoverTab();
    if (!tab) return;
    openBrowserTakeoverTab();
    startLocalSignIn(tab.id);
  }

  async function finishLocalSignIn(check = false) {
    const current = localSignIn();
    if (!current || current.pending) return;
    const { t, errorMessage } = currentText();
    const server = deps.props.server?.name ?? "";
    updateLocalSignIn(current.tabId, { pending: true, error: undefined });
    try {
      const result = await conversationPort().browser.finishLocalSignIn({ send: true, check });
      if (!result?.signedIn) {
        updateLocalSignIn(current.tabId, {
          pending: false,
          windowOpen: result !== null && (check || current.windowOpen),
          error:
            result && result.cookies > 0
              ? t("browser.signIn.stillSignedOut", { site: current.site, server })
              : t("browser.signIn.notFound", { site: current.site }),
        });
        if (result && check) waitForLocalSignIn(current.tabId, current.url);
        return;
      }
      setLocalSignIn(null);
      toast.success(t("browser.signIn.sent", { site: current.site, server }));
      if (deps.props.browserTakeover?.tabId === current.tabId) void respondToBrowserTakeover("complete");
    } catch (error) {
      updateLocalSignIn(current.tabId, { pending: false, error: errorMessage(error, t("browser.signIn.failed")) });
    }
  }

  function cancelLocalSignIn() {
    if (!localSignIn()) return;
    setLocalSignIn(null);
    void conversationPort()
      .browser.finishLocalSignIn({ send: false })
      .catch(() => undefined);
  }

  const agentsByThreadId = createMemo(() => new Map(deps.props.agents.map((agent) => [agent.threadId, agent])));

  const activeBrowserControl = createMemo(() => {
    if (deps.props.browserEnabled === false) return undefined;
    const sessions = deps.props.browserControlState.sessions;
    const activeTab = activeBrowserTab();
    const forActiveTab = activeTab?.ownerThreadId
      ? sessions.filter((session) => session.threadId === activeTab.ownerThreadId)
      : [];
    const forActiveAgent = deps.props.agent?.threadId
      ? sessions.filter((session) => session.threadId === deps.props.agent?.threadId)
      : [];
    const candidates = forActiveTab.length > 0 ? forActiveTab : forActiveAgent;
    return newestBrowserControlSession(candidates);
  });
  const actingBrowserControl = createMemo(() => {
    const control = activeBrowserControl();
    return control?.phase === "acting" ? control : undefined;
  });
  const browserControlAgent = createMemo(() => {
    const control = activeBrowserControl();
    return control ? agentsByThreadId().get(control.threadId) : undefined;
  });
  const browserControlForTab = (tab: BrowserTab) =>
    sharedBrowserControlForTab(deps.props.browserControlState.sessions, tab, activeBrowserTab()?.id);
  const browserControllerForTab = (tab: BrowserTab) => {
    const control = browserControlForTab(tab);
    return control ? agentsByThreadId().get(control.threadId) : undefined;
  };

  async function openBrowserAddress(address = deps.browserAddress(), newTab = false): Promise<BrowserTab | undefined> {
    if (!browserInteractionAvailable()) return;
    const value = address.trim();
    if (!value) return;
    const owner = channel && !deps.props.agent ? channel.browserOwner() : viewOwner();
    const targetAgentId = deps.props.agent?.id;
    const target = targetAgentId ? { agentId: targetAgentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    const analytics = desktopAnalytics.scope();
    const url = browserAddressUrl(value);
    const canNavigateCurrentTab = serverSupportsCapability(deps.props.server, TEAM_BROWSER_NAVIGATION_CAPABILITY);
    const currentTab = newTab || !canNavigateCurrentTab ? undefined : activeBrowserTab();
    if (currentTab) {
      if (closingBrowserTabIds.has(currentTab.id)) return;
      try {
        await conversationRuntime(deps.props).browser.navigate({ tabId: currentTab.id, url });
      } catch (error) {
        const text = currentText();
        deps.setComposerError(text.errorMessage(error, text.t("browser.error.openAddress")), target, error);
      }
      return;
    }
    if (!owner) {
      deps.setComposerError(currentText().t("browser.error.channelNoBrowserMember"), target);
      return;
    }
    const serverId = deps.props.server?.id ?? "local";
    const agentId = viewId();
    const canonicalUrl = canonicalBrowserUrl(url);
    const requestKey = JSON.stringify([serverId, agentId, canonicalUrl]);
    const pendingRequest = deps.browserOpenRequests.get(requestKey);
    if (pendingRequest) return pendingRequest.promise;
    const request = (async () => {
      try {
        const tab = await conversationRuntime(deps.props).browser.open({
          url,
          ownerThreadId: owner.threadId,
          ownerAgentId: owner.agentId,
          focus: true,
        });
        deps.setBrowserAddress(tab.url);
        analytics.track("browser_action", { action: "open", result: "succeeded" });
        return tab;
      } catch (error) {
        deps.setBrowserAddress(url);
        analytics.track("browser_action", {
          action: "open",
          result: "failed",
          failure_code: "browser_open_failed",
        });
        const text = currentText();
        deps.setComposerError(text.errorMessage(error, text.t("browser.error.openAddress")), target, error);
        return undefined;
      }
    })();
    const pendingRequestState = {
      promise: request,
      serverId,
      agentId,
      url: canonicalUrl,
      existingTabIds: new Set(browserTabs().map((tab) => tab.id)),
    };
    deps.browserOpenRequests.set(requestKey, pendingRequestState);
    try {
      return await request;
    } finally {
      if (deps.browserOpenRequests.get(requestKey) === pendingRequestState) {
        deps.browserOpenRequests.delete(requestKey);
      }
    }
  }

  async function closeBrowserTab(tabId: string) {
    if (
      !browserInteractionAvailable() ||
      closingBrowserTabIds.has(tabId) ||
      !allBrowserTabs().some((tab) => tab.id === tabId)
    ) {
      return;
    }
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    closingBrowserTabIds.add(tabId);
    try {
      await deps.props.onCloseBrowserTab(tabId);
    } catch (error) {
      deps.setComposerError(currentText().t("browser.error.closeTab"), target, error);
    } finally {
      closingBrowserTabIds.delete(tabId);
    }
  }

  function activateBrowserTab(tabId: string) {
    if (
      !browserInteractionAvailable() ||
      closingBrowserTabIds.has(tabId) ||
      !browserTabs().some((tab) => tab.id === tabId)
    ) {
      return;
    }
    deps.props.onActivateBrowserTab(tabId);
  }

  function showBrowserTabOf(agent: Pick<AgentProfile, "id" | "threadId">, tabId: string) {
    if (!browserInteractionAvailable() || closingBrowserTabIds.has(tabId)) return false;
    const index = tabsOwnedBy(agent).findIndex((tab) => tab.id === tabId);
    if (index < 0) return false;
    lastShownTabs.set(agent.id, { id: tabId, index });
    deps.props.onActivateBrowserTab(tabId);
    return true;
  }

  async function reloadBrowserTab(tabId: string) {
    if (
      !browserInteractionAvailable() ||
      closingBrowserTabIds.has(tabId) ||
      !browserTabs().some((tab) => tab.id === tabId)
    ) {
      return;
    }
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    const analytics = desktopAnalytics.scope();
    try {
      await conversationRuntime(deps.props).browser.reload(tabId);
      analytics.track("browser_action", { action: "reload", result: "succeeded" });
    } catch (error) {
      deps.setComposerError(currentText().t("browser.error.reloadTab"), target, error);
      analytics.track("browser_action", {
        action: "reload",
        result: "failed",
        failure_code: "browser_reload_failed",
      });
    }
  }

  const [permissionAnswerPending, setPermissionAnswerPending] = createSignal(false);

  async function answerBrowserPermission(tabId: string, requestId: string, allow: boolean, always = false) {
    if (!browserInteractionAvailable() || permissionAnswerPending()) return;
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    const browser = conversationRuntime(deps.props).browser;
    setPermissionAnswerPending(true);
    try {
      const result = await answerLocationRequest(browser, deps.props.server?.kind === "remote", {
        tabId,
        requestId,
        allow,
        ...(allow && always ? { always: true } : {}),
      });
      if (result === "unavailable") deps.setComposerError(currentText().t("browser.location.unavailable"), target);
    } catch (error) {
      deps.setComposerError(currentText().t("browser.location.answerFailed"), target, error);
    } finally {
      setPermissionAnswerPending(false);
    }
  }

  async function stopBrowserTab(tabId: string) {
    if (
      !browserInteractionAvailable() ||
      closingBrowserTabIds.has(tabId) ||
      !browserTabs().some((tab) => tab.id === tabId)
    ) {
      return;
    }
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    try {
      await conversationRuntime(deps.props).browser.stop(tabId);
    } catch (error) {
      deps.setComposerError(currentText().t("browser.error.stopLoading"), target, error);
    }
  }

  async function answerBrowserHttpSignIn(tabId: string, answer: { username: string; password: string } | null) {
    await conversationRuntime(deps.props).browser.answerHttpSignIn(
      answer ? { tabId, username: answer.username, password: answer.password } : { tabId, cancel: true },
    );
  }

  async function navigateBrowserTab(tabId: string, direction: "back" | "forward") {
    if (
      !browserInteractionAvailable() ||
      closingBrowserTabIds.has(tabId) ||
      !browserTabs().some((tab) => tab.id === tabId)
    ) {
      return;
    }
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    try {
      await conversationRuntime(deps.props).browser.navigate({ tabId, direction });
    } catch (error) {
      deps.setComposerError(
        currentText().t(direction === "back" ? "browser.error.navigateBack" : "browser.error.navigateForward"),
        target,
        error,
      );
    }
  }

  const takenBrowserTabIds = new Set<string>();

  async function takeBrowserControl(tabId: string) {
    if (await setBrowserControl(tabId, "take")) takenBrowserTabIds.add(tabId);
  }

  async function releaseBrowserControl(tabId: string) {
    if (await setBrowserControl(tabId, "release")) takenBrowserTabIds.delete(tabId);
  }

  let fullViewWasOpen = false;
  createEffect(browserExpandedOpen, (open) => {
    const closed = fullViewWasOpen && !open;
    fullViewWasOpen = open;
    if (!closed) return;
    const held = new Set(untrack(allBrowserTabs).flatMap((tab) => (tab.userControl ? [tab.id] : [])));
    for (const tabId of [...takenBrowserTabIds]) {
      if (held.has(tabId)) void releaseBrowserControl(tabId);
      else takenBrowserTabIds.delete(tabId);
    }
  });

  async function setBrowserControl(tabId: string, action: "take" | "release"): Promise<boolean> {
    const tabs = action === "take" ? browserTabs() : allBrowserTabs();
    if (!browserInteractionAvailable() || closingBrowserTabIds.has(tabId) || !tabs.some((tab) => tab.id === tabId)) {
      return false;
    }
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    const browser = conversationRuntime(deps.props).browser;
    try {
      if (action === "take") await browser.takeControl(tabId);
      else await browser.releaseControl(tabId);
      return true;
    } catch (error) {
      deps.setComposerError(
        currentText().t(action === "take" ? "browser.error.takeControl" : "browser.error.releaseControl"),
        target,
        error,
      );
      return false;
    }
  }

  type BrowserTeachState =
    | { phase: "ready"; pending: boolean }
    | {
        phase: "recording";
        tabId: string;
        agentId: string | undefined;
        startedAt: number;
        controlled: boolean;
        pending: boolean;
      };
  const [teach, setTeach] = createSignal<BrowserTeachState | null>(null);
  createEffect(
    () => {
      const current = teach();
      if (!current) return undefined;
      const controlled =
        current.phase === "recording" && allBrowserTabs().some((tab) => tab.id === current.tabId && tab.userControl);
      const moved = current.phase === "recording" && deps.props.agent?.id !== current.agentId;
      return { current, controlled, moved, open: browserExpandedOpen() };
    },
    (state) => {
      if (!state) return;
      const { current, controlled, moved, open } = state;
      if (current.phase === "ready") {
        if (!open) setTeach(null);
        return;
      }
      if (moved) {
        takenBrowserTabIds.delete(current.tabId);
        setTeach(null);
        void conversationRuntime(deps.props)
          .browser.stopTeach({ tabId: current.tabId, save: false })
          .catch(() => undefined);
        return;
      }
      if (controlled && !current.controlled) setTeach({ ...current, controlled: true });
      else if (!controlled && current.controlled) setTeach(null);
    },
  );
  const browserTeach = () => {
    const current = teach();
    if (!current) return null;
    return current.phase === "ready"
      ? { phase: current.phase, pending: current.pending }
      : { phase: current.phase, pending: current.pending, tabId: current.tabId, startedAt: current.startedAt };
  };
  const canTeachBrowserTask = () =>
    browserInteractionAvailable() &&
    Boolean(deps.props.agent) &&
    serverSupportsCapability(deps.props.server, BROWSER_TEACH_CAPABILITY) &&
    serverSupportsCapability(deps.props.server, BROWSER_USER_CONTROL_CAPABILITY);

  async function openBrowserTeach() {
    if (!canTeachBrowserTask() || teach()) return;
    const tab = activeBrowserTab() ?? (await openBrowserAddress(BROWSER_NEW_TAB_URL, true));
    if (!tab || closingBrowserTabIds.has(tab.id)) return;
    deps.panels.reattachBrowserWindow();
    setTeach({ phase: "ready", pending: false });
  }

  function closeBrowserTeach() {
    if (teach()?.phase === "ready") setTeach(null);
  }

  async function startBrowserTeach() {
    const tab = activeBrowserTab();
    const current = teach();
    if (!tab || current?.phase !== "ready" || current.pending) return;
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    setTeach({ phase: "ready", pending: true });
    try {
      await conversationRuntime(deps.props).browser.startTeach(tab.id);
      takenBrowserTabIds.add(tab.id);
      setTeach({
        phase: "recording",
        tabId: tab.id,
        agentId,
        startedAt: Date.now(),
        controlled: false,
        pending: false,
      });
    } catch (error) {
      setTeach({ phase: "ready", pending: false });
      const text = currentText();
      deps.setComposerError(text.errorMessage(error, text.t("browser.error.teachStart")), target, error);
    }
  }

  async function stopBrowserTeach(save: boolean): Promise<BrowserTeachStep[] | undefined> {
    const current = teach();
    if (current?.phase !== "recording" || current.pending) return undefined;
    const { tabId } = current;
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    setTeach({ ...current, pending: true });
    try {
      const steps = await conversationRuntime(deps.props).browser.stopTeach({ tabId, save });
      takenBrowserTabIds.delete(tabId);
      setTeach(null);
      if (!save) return undefined;
      deps.panels.setActiveRightPanel("none");
      if (steps.length > 1) return steps;
      toast(currentText().t("browser.error.teachEmpty"));
      return undefined;
    } catch (error) {
      setTeach((state) => (state?.phase === "recording" ? { ...state, pending: false } : state));
      deps.setComposerError(currentText().t("browser.error.teachStop"), target, error);
      return undefined;
    }
  }

  interface BrowserLocalCommentState {
    phase: "ready" | "on";
    tabId: string | null;
    pending: boolean;
    pins: readonly BrowserAnnotatePin[];
    comments: readonly PageComment[];
    onPageCommentIds: readonly string[];
    composePinId: string | null;
    composeOpen: boolean;
    composeText: string;
    threadCommentId: string | null;
    previewCommentId: string | null;
    replyDrafts: Readonly<Record<string, string>>;
    editing: boolean;
    editText: string;
    paused: boolean;
    sendToAgent: boolean;
    sending: boolean;
    listOpen: boolean;
    newAgentReplies: ReadonlySet<string>;
    panelScope: "page" | "all";
    panelIncludeResolved: boolean;
    allComments: readonly PageComment[];
    allTruncated: boolean;
    viewport: {
      scrollX: number;
      scrollY: number;
      viewportWidth: number;
      viewportHeight: number;
    } | null;
    readOnly: boolean;
  }

  const [localComments, setLocalComments] = createSignal<BrowserLocalCommentState | null>(null);
  const [ambientComments, setAmbientComments] = createSignal<{
    tabId: string;
    comments: readonly PageComment[];
  } | null>(null);
  let localCommentRequest = 0;
  let localPreviewTimer: number | null = null;
  let lastLocalPresentation: string | null = null;
  let submittingCommentPinId: string | null = null;

  const commentPortal = (): BrowserCommentPortal => (deps.props.server?.kind === "remote" ? "remote" : "local");
  const canWriteComments = () => {
    if (commentPortal() === "local") return true;
    const level = deps.props.agentAccessLevel;
    return level !== "view" && level !== "none";
  };
  const commentsAvailable = () =>
    browserInteractionAvailable() &&
    Boolean(deps.props.agent) &&
    serverSupportsCapability(deps.props.server, PAGE_COMMENTS_CAPABILITY) &&
    serverSupportsCapability(deps.props.server, BROWSER_USER_CONTROL_CAPABILITY);
  const canAnnotateBrowserPage = () => commentsAvailable() && canWriteComments();
  const commentsPort = () => browserCommentsPort(conversationRuntime(deps.props), commentPortal());
  const ownMemberId = () => {
    const email = deps.props.currentUserEmail;
    if (!email) return null;
    return deps.props.presence.members.find((member) => member.email === email)?.id ?? null;
  };
  function commentAuthorName(comment: PageComment): string | null {
    if (comment.authorMemberId !== null && comment.authorMemberId === ownMemberId())
      return currentText().t("browser.comment.you");
    const name = comment.authorName?.trim() ?? "";
    if (name.length > 0) return name;
    return comment.authorMemberId === null ? currentText().t("browser.comment.you") : null;
  }

  function commentIsOwn(comment: PageComment): boolean {
    if (comment.own !== undefined) return comment.own;
    if (comment.authorMemberId === null) return commentPortal() === "local";
    return deps.props.isOwnSender(comment.authorMemberId) || comment.authorMemberId === ownMemberId();
  }

  function commentReplyIsOwn(reply: PageCommentReply): boolean {
    if (reply.author !== "user") return false;
    if (reply.own !== undefined) return reply.own;
    if (reply.authorMemberId === null) return commentPortal() === "local";
    return deps.props.isOwnSender(reply.authorMemberId) || reply.authorMemberId === ownMemberId();
  }

  function commentCanRemoveThread(comment: PageComment): boolean {
    if (commentIsOwn(comment)) return true;
    return deps.props.server?.kind === "remote" && serverRoleCanAdminister(deps.props.server);
  }

  function localCommentNumber(comments: readonly PageComment[], commentId: string): number {
    return pageCommentNumber(comments, commentId);
  }

  function commentAnswered(comment: PageComment): boolean {
    return comment.state === "sent" && comment.replies.some((reply) => reply.author === "agent");
  }

  function localCommentRows(state: BrowserLocalCommentState): BrowserCommentRow[] {
    return state.comments.map((comment) => commentRow(state, comment, state.comments));
  }

  function commentRow(
    state: BrowserLocalCommentState,
    comment: PageComment,
    comments: readonly PageComment[],
  ): BrowserCommentRow {
    return {
      id: comment.id,
      number: localCommentNumber(comments, comment.id),
      page: comment.page,
      authorName: commentAuthorName(comment),
      text: comment.text,
      state: comment.state,
      replies: comment.replies.length,
      createdAt: comment.createdAt,
      onPage: state.onPageCommentIds.includes(comment.id),
      own: commentIsOwn(comment),
      answered: commentAnswered(comment),
      hasNewReply: state.newAgentReplies.has(comment.id),
    };
  }

  function personAuthor(): BrowserCommentAuthor | null {
    const email = deps.props.currentUserEmail;
    const member = email ? deps.props.presence.members.find((entry) => entry.email === email) : undefined;
    const displayName = member?.name?.trim() ?? "";
    const name = displayName.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(displayName) ? displayName : "You";
    const avatarUrl = member?.avatarUrl;
    const safeUrl = avatarUrl && /^(data:|app:)/u.test(avatarUrl) ? avatarUrl : null;
    return { name, avatar: safeUrl ? { url: safeUrl } : null };
  }

  function agentAvatar(): BrowserCommentAvatar | null {
    const agent = deps.props.agent;
    if (!agent) return null;
    const safeUrl = agent.avatarUrl && /^(data:|app:)/u.test(agent.avatarUrl) ? agent.avatarUrl : null;
    return safeUrl
      ? { url: safeUrl }
      : { seed: agent.avatarSeed, hue: agent.avatarHue, color: agent.avatarColor ?? null };
  }

  function agentAccent(): string | null {
    const agent = deps.props.agent;
    if (!agent) return null;
    return avatarHeadColor(agent.avatarSeed, agent.avatarHue, agent.avatarColor ?? null).toLowerCase();
  }

  function panelRows(state: BrowserLocalCommentState): BrowserCommentRow[] {
    const source = state.panelScope === "page" ? state.comments : state.allComments;
    const comments = source
      .filter((comment) => state.panelIncludeResolved || comment.state !== "resolved")
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return comments.map((comment) =>
      commentRow(
        state,
        comment,
        comments.filter((entry) => entry.page === comment.page),
      ),
    );
  }

  async function loadAllComments() {
    const calls = commentsPort();
    const agentId = deps.props.agent?.id;
    const current = untrack(localComments);
    if (!agentId || current?.phase !== "on") return;
    const includeResolved = current.panelIncludeResolved;
    const result = await calls.listAll({ agentId, includeResolved }).catch(() => null);
    if (!result) return;
    setLocalComments((state) =>
      state?.phase === "on" && state.panelIncludeResolved === includeResolved
        ? { ...state, allComments: result.comments, allTruncated: result.truncated }
        : state,
    );
  }

  function updateLocalComment(comment: PageComment) {
    setLocalComments((state) =>
      state?.phase === "on"
        ? { ...state, comments: state.comments.map((item) => (item.id === comment.id ? comment : item)) }
        : state,
    );
  }

  function clearLocalPreview() {
    if (localPreviewTimer !== null) window.clearTimeout(localPreviewTimer);
    localPreviewTimer = null;
  }

  function closeLocalPreviewLater(commentId: string) {
    clearLocalPreview();
    localPreviewTimer = window.setTimeout(() => {
      localPreviewTimer = null;
      setLocalComments((state) =>
        state?.phase === "on" && state.previewCommentId === commentId ? { ...state, previewCommentId: null } : state,
      );
    }, 150);
  }

  async function loadLocalComments(tabId: string) {
    const calls = commentsPort();
    const request = ++localCommentRequest;
    const comments = await calls.list(tabId);
    if (request === localCommentRequest)
      setLocalComments((state) => {
        if (state?.phase !== "on" || state.tabId !== tabId) return state;
        const previous = new Map(state.comments.map((comment) => [comment.id, comment]));
        const newAgentReplies = new Set(state.newAgentReplies);
        for (const comment of comments) {
          const before = previous.get(comment.id);
          const latest = comment.replies.at(-1);
          if (
            before &&
            comment.replies.length > before.replies.length &&
            latest?.author === "agent" &&
            comment.id !== state.threadCommentId
          )
            newAgentReplies.add(comment.id);
          if (comment.id === state.threadCommentId) newAgentReplies.delete(comment.id);
        }
        return { ...state, comments, newAgentReplies };
      });
    return comments;
  }

  async function openLocalComments() {
    if (!commentsAvailable() || teach()) return;
    if (localComments()) {
      deps.panels.reattachBrowserWindow();
      return;
    }
    const tab = activeBrowserTab() ?? (await openBrowserAddress(BROWSER_NEW_TAB_URL, true));
    if (!tab || closingBrowserTabIds.has(tab.id)) return;
    deps.panels.reattachBrowserWindow();
    if (commentPortal() === "remote" && !canWriteComments()) {
      setLocalComments({
        phase: "on",
        tabId: tab.id,
        pending: false,
        pins: [],
        comments: [],
        onPageCommentIds: [],
        composePinId: null,
        composeOpen: false,
        composeText: "",
        threadCommentId: null,
        previewCommentId: null,
        replyDrafts: {},
        editing: false,
        editText: "",
        paused: false,
        sendToAgent: lastCommentSendChoice,
        sending: false,
        listOpen: false,
        newAgentReplies: new Set(),
        panelScope: lastCommentPanelScope,
        panelIncludeResolved: lastCommentPanelIncludeResolved,
        allComments: [],
        allTruncated: false,
        viewport: null,
        readOnly: true,
      });
      await loadLocalComments(tab.id);
      if (lastCommentPanelScope === "all") await loadAllComments();
      return;
    }
    setLocalComments({
      phase: "ready",
      tabId: tab.id,
      pending: false,
      pins: [],
      comments: [],
      onPageCommentIds: [],
      composePinId: null,
      composeOpen: false,
      composeText: "",
      threadCommentId: null,
      previewCommentId: null,
      replyDrafts: {},
      editing: false,
      editText: "",
      paused: false,
      sendToAgent: lastCommentSendChoice,
      sending: false,
      listOpen: false,
      newAgentReplies: new Set(),
      panelScope: lastCommentPanelScope,
      panelIncludeResolved: lastCommentPanelIncludeResolved,
      allComments: [],
      allTruncated: false,
      viewport: null,
      readOnly: false,
    });
  }

  async function remoteCommentsStarted(tabId: string): Promise<boolean> {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1_000));
      const state = await commentsPort()
        .state(tabId)
        .catch(() => null);
      if (state?.active) return true;
      if (activeBrowserTab()?.id !== tabId) return false;
    }
    return false;
  }

  async function startLocalComments(tabId: string) {
    const current = untrack(localComments);
    if (!current || current.pending) return;
    if (current.phase === "on" && current.tabId === tabId) return;
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    setLocalComments({ ...current, tabId, pending: true });
    try {
      await commentsPort()
        .start(tabId)
        .catch(async (error: unknown) => {
          if (commentPortal() !== "remote" || !(await remoteCommentsStarted(tabId))) throw error;
        });
      takenBrowserTabIds.add(tabId);
      setLocalComments({
        phase: "on",
        tabId,
        pending: false,
        pins: [],
        comments: [],
        onPageCommentIds: [],
        composePinId: null,
        composeOpen: false,
        composeText: "",
        threadCommentId: null,
        previewCommentId: null,
        replyDrafts: {},
        editing: false,
        editText: "",
        paused: false,
        sendToAgent: lastCommentSendChoice,
        sending: false,
        listOpen: false,
        newAgentReplies: new Set(),
        panelScope: lastCommentPanelScope,
        panelIncludeResolved: lastCommentPanelIncludeResolved,
        allComments: [],
        allTruncated: false,
        viewport: null,
        readOnly: false,
      });
      await loadLocalComments(tabId);
    } catch (error) {
      setLocalComments(null);
      const text = currentText();
      deps.setComposerError(text.errorMessage(error, text.t("browser.error.annotateStart")), target, error);
    }
  }

  async function stopLocalComments() {
    const current = untrack(localComments);
    if (current?.phase !== "on" || current.pending) return;
    const tabId = current.tabId;
    if (tabId === null) return;
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    if (current.readOnly) {
      clearLocalPreview();
      localCommentRequest += 1;
      setLocalComments(null);
      return;
    }
    setLocalComments({ ...current, pending: true });
    try {
      await commentsPort().stop(tabId);
      takenBrowserTabIds.delete(tabId);
      clearLocalPreview();
      localCommentRequest += 1;
      setLocalComments(null);
    } catch (error) {
      setLocalComments({ ...current, pending: false });
      const text = currentText();
      deps.setComposerError(text.errorMessage(error, text.t("browser.error.annotateStop")), target, error);
    }
  }

  async function toggleLocalComments() {
    const current = untrack(localComments);
    if (!current) {
      await openLocalComments();
      return;
    }
    if (current.phase === "ready") {
      const tabId = current.tabId ?? activeBrowserTab()?.id;
      if (tabId) await startLocalComments(tabId);
      return;
    }
    await stopLocalComments();
  }

  function clearReplyDot(tabId: string, commentId: string) {
    void commentsPort()
      .seen(tabId, [commentId])
      .catch(() => undefined);
  }

  async function selectLocalComment(commentId: string) {
    let current = untrack(localComments);
    if (!current) {
      await openLocalComments();
      current = untrack(localComments);
    }
    if (!current) return;
    if (current.phase === "ready") {
      const tabId = current.tabId ?? activeBrowserTab()?.id;
      if (!tabId) return;
      await startLocalComments(tabId);
      current = untrack(localComments);
    }
    if (current?.phase !== "on" || current.tabId === null) return;
    let comment = current.comments.find((item) => item.id === commentId);
    if (!comment) comment = current.allComments.find((item) => item.id === commentId);
    if (!comment) return;
    const tabId = current.tabId;
    const tab = allBrowserTabs().find((entry) => entry.id === tabId);
    const currentPage = commentPageAddress(tab?.url);
    if (commentNeedsNavigation(currentPage, comment.page)) {
      try {
        await conversationRuntime(deps.props).browser.navigate({ tabId, url: comment.page });
        await loadLocalComments(tabId);
        comment = untrack(localComments)?.comments.find((item) => item.id === commentId) ?? comment;
      } catch {
        return;
      }
    }
    if (untrack(localComments)?.onPageCommentIds.includes(commentId))
      void commentsPort()
        .scroll(tabId, commentId)
        .catch(() => undefined);
    openCommentThread(tabId, commentId);
  }

  function openCommentThread(tabId: string, commentId: string) {
    setLocalComments((state) => {
      if (state?.phase !== "on") return state;
      const newAgentReplies = new Set(state.newAgentReplies);
      newAgentReplies.delete(commentId);
      return { ...commentSelectionState(state, commentId), newAgentReplies };
    });
    clearReplyDot(tabId, commentId);
  }

  function handleCommentHover(tabId: string, commentId: string | null) {
    const current = untrack(localComments);
    if (current?.phase !== "on" || current.tabId !== tabId) return;
    if (current.threadCommentId !== null || current.composeOpen) return;
    if (commentId === null) {
      if (current.previewCommentId !== null) closeLocalPreviewLater(current.previewCommentId);
      return;
    }
    clearLocalPreview();
    setLocalComments((state) => (state?.phase === "on" ? { ...state, previewCommentId: commentId } : state));
  }

  function handleLocalHover(tabId: string, hover: BrowserAnnotateHover) {
    if (hover.tabId !== tabId) return;
    handleCommentHover(tabId, hover.commentId);
  }

  let remoteHoverReadAt = 0;
  let remoteHoverRequest = 0;
  function hoverBrowserCommentAt(point: { x: number; y: number }, frame: { width: number; height: number }) {
    const current = untrack(localComments);
    if (commentPortal() !== "remote" || current?.phase !== "on" || current.tabId === null || current.paused) return;
    if (current.threadCommentId !== null || current.composeOpen) return;
    const viewport = current.viewport;
    if (viewport === null || frame.width <= 0 || frame.height <= 0) return;
    const now = Date.now();
    if (now - remoteHoverReadAt < 100) return;
    remoteHoverReadAt = now;
    const tabId = current.tabId;
    const request = ++remoteHoverRequest;
    void commentsPort()
      .hover(
        tabId,
        (point.x * viewport.viewportWidth) / frame.width,
        (point.y * viewport.viewportHeight) / frame.height,
      )
      .then((commentId) => {
        if (request === remoteHoverRequest) handleCommentHover(tabId, commentId);
      })
      .catch(() => undefined);
  }

  function leaveBrowserCommentHover() {
    const current = untrack(localComments);
    if (commentPortal() !== "remote" || current?.phase !== "on" || current.tabId === null) return;
    remoteHoverReadAt = 0;
    remoteHoverRequest += 1;
    handleCommentHover(current.tabId, null);
  }

  function commentPageAddress(url: string | undefined): string | null {
    if (url === undefined || !URL.canParse(url)) return null;
    const address = new URL(url);
    if ((address.protocol !== "http:" && address.protocol !== "https:") || address.hostname.length === 0) return null;
    address.username = "";
    address.password = "";
    address.search = "";
    address.hash = "";
    return address.href;
  }

  const commentSendPending = new Set<string>();
  let commentSendQueue: Promise<void> = Promise.resolve();
  let commentSendActive = 0;

  function beginCommentSend() {
    commentSendActive += 1;
    setLocalComments((state) => (state?.phase === "on" ? { ...state, sending: true } : state));
  }

  function endCommentSend() {
    commentSendActive = Math.max(0, commentSendActive - 1);
    if (commentSendActive > 0) return;
    setLocalComments((state) => (state?.phase === "on" ? { ...state, sending: false } : state));
  }

  async function sendWithinLimit(work: Promise<boolean>): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), 60_000);
    });
    try {
      return await Promise.race([work, limit]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  function sendLocalComments(
    commentIds: readonly string[],
    explicitComments?: readonly PageComment[],
  ): Promise<boolean> {
    const current = untrack(localComments);
    if (current?.phase !== "on" || current.tabId === null) return Promise.resolve(false);
    const wanted = [...new Set(commentIds)].filter((commentId) => !commentSendPending.has(commentId));
    if (wanted.length === 0) return Promise.resolve(false);
    for (const commentId of wanted) commentSendPending.add(commentId);
    let begun = false;
    const run = async (): Promise<boolean> => {
      const state = untrack(localComments);
      if (state?.phase !== "on" || state.tabId === null) return false;
      const tabId = state.tabId;
      const port = commentsPort();
      const fresh = await port.list(tabId).catch(() => null);
      const all = fresh ?? state.comments;
      const selected = new Set(wanted);
      const fallback = (explicitComments ?? all).filter((comment) => selected.has(comment.id));
      const comments = all.some((comment) => selected.has(comment.id))
        ? all.filter((comment) => selected.has(comment.id))
        : fallback;
      if (comments.length === 0) return false;
      const agentId = deps.props.agent?.id;
      if (!agentId) return false;
      const tab = allBrowserTabs().find((entry) => entry.id === tabId);
      const page = commentPageAddress(tab?.url);
      const numbers: Record<string, number> = {};
      for (const comment of comments) numbers[comment.id] = pageCommentNumber(all, comment.id);
      const { t } = currentText();
      const message = t("browser.comment.send.message", {
        count: comments.length,
        page: page ?? "",
      });
      beginCommentSend();
      begun = true;
      let image: string | null = null;
      if (!state.paused) {
        image = await commentsPort()
          .capture(tabId)
          .catch(() => null);
      }
      const files = browserCommentFiles(t, page, comments, numbers, image, {
        comment: commentIsOwn,
        reply: commentReplyIsOwn,
      });
      const target = { agentId, serverId: deps.props.server?.id ?? "local" };
      const receipt: SendReceipt = {
        onAccepted: (messageId) => {
          void commentsPort()
            .markSent({ commentIds: comments.map((comment) => comment.id), messageId })
            .catch(() => undefined);
        },
        onFailed: () => {
          toast(currentText().t("browser.comment.send.failed"));
        },
      };
      const accepted = await sendWithinLimit(deps.sendPageCommentFiles(message, files, receipt, target));
      if (!accepted) toast(currentText().t("browser.comment.send.failed"));
      return accepted;
    };
    const result = commentSendQueue.then(run, run);
    commentSendQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result.finally(() => {
      for (const commentId of wanted) commentSendPending.delete(commentId);
      if (begun) endCommentSend();
    });
  }

  async function submitLocalComment(tabId: string, pinId: string, text: string) {
    if (submittingCommentPinId === pinId) return;
    const calls = commentsPort();
    submittingCommentPinId = pinId;
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    const send = untrack(localComments)?.sendToAgent ?? true;
    try {
      const comment = await calls.create(tabId, pinId, text);
      setLocalComments((state) =>
        state?.phase === "on"
          ? {
              ...state,
              composePinId: null,
              composeOpen: false,
              composeText: "",
              threadCommentId: null,
              previewCommentId: null,
            }
          : state,
      );
      await loadLocalComments(tabId);
      if (send) await sendLocalComments([comment.id]);
    } catch (error) {
      const current = currentText();
      deps.setComposerError(current.errorMessage(error, current.t("browser.error.commentSave")), target, error);
    } finally {
      if (submittingCommentPinId === pinId) submittingCommentPinId = null;
    }
  }

  async function cancelLocalPin(tabId: string, pinId: string) {
    try {
      await commentsPort().removePin(tabId, pinId);
    } catch {}
    setLocalComments((state) =>
      state?.phase === "on" && state.composePinId === pinId
        ? { ...state, composePinId: null, composeOpen: false, composeText: "" }
        : state,
    );
  }

  async function runLocalComment(action: (calls: BrowserCommentsPort) => Promise<void>, fallbackKey: AppTextKey) {
    const calls = commentsPort();
    const agentId = deps.props.agent?.id;
    const target = agentId ? { agentId, serverId: deps.props.server?.id ?? "local" } : undefined;
    try {
      await action(calls);
    } catch (error) {
      const current = currentText();
      deps.setComposerError(current.errorMessage(error, current.t(fallbackKey)), target, error);
    }
  }

  function handleLocalCommentAction(tabId: string, action: BrowserCommentAction) {
    const current = untrack(localComments);
    if (current?.phase !== "on" || current.tabId !== tabId) return;
    switch (action.type) {
      case "text":
        setLocalComments((state) =>
          state?.phase === "on" && state.composePinId === action.pinId ? { ...state, composeText: action.text } : state,
        );
        return;
      case "submit":
        void submitLocalComment(tabId, action.pinId, action.text);
        return;
      case "cancel":
        void cancelLocalPin(tabId, action.pinId);
        return;
      case "close":
        setLocalComments((state) => {
          if (state?.phase !== "on") return state;
          if (state.threadCommentId !== null) return { ...state, threadCommentId: null, editing: false };
          if (state.composePinId !== null) return { ...state, composeOpen: false };
          if (state.listOpen) return { ...state, listOpen: false };
          return { ...state, previewCommentId: null };
        });
        return;
      case "reply":
        void runLocalComment(async (calls) => {
          const send = untrack(localComments)?.sendToAgent ?? true;
          const comment = await calls.reply({ commentId: action.commentId, text: action.text });
          updateLocalComment(comment);
          setLocalComments((state) =>
            state?.phase === "on" ? { ...state, replyDrafts: { ...state.replyDrafts, [action.commentId]: "" } } : state,
          );
          if (send) await sendLocalComments([comment.id], [comment]);
          void loadAllComments();
        }, "browser.error.commentReply");
        return;
      case "sendToAgent":
        lastCommentSendChoice = action.value;
        setLocalComments((state) => (state?.phase === "on" ? { ...state, sendToAgent: action.value } : state));
        return;
      case "select":
        void selectLocalComment(action.commentId);
        return;
      case "sendComment":
        void sendLocalComments([action.commentId]);
        return;
      case "sendDrafts": {
        const drafts = untrack(localComments);
        if (drafts?.phase === "on") {
          const shown = drafts.panelScope === "all" ? drafts.allComments : drafts.comments;
          void sendLocalComments(
            shown.filter((comment) => comment.state === "draft").map((comment) => comment.id),
            shown.filter((comment) => comment.state === "draft"),
          );
        }
        return;
      }
      case "panelFilter":
        lastCommentPanelScope = action.scope;
        lastCommentPanelIncludeResolved = action.includeResolved;
        setLocalComments((state) =>
          state?.phase === "on"
            ? {
                ...state,
                panelScope: action.scope,
                panelIncludeResolved: action.includeResolved,
                allComments: action.scope === "all" ? state.allComments : [],
                allTruncated: action.scope === "all" ? state.allTruncated : false,
              }
            : state,
        );
        if (action.scope === "all") void loadAllComments();
        return;
      case "editReply":
        void runLocalComment(async (calls) => {
          const comment = await calls.updateReply({
            commentId: action.commentId,
            replyId: action.replyId,
            text: action.text,
          });
          updateLocalComment(comment);
        }, "browser.error.commentEdit");
        return;
      case "removeReply":
        void runLocalComment(async (calls) => {
          const comment = await calls.removeReply({ commentId: action.commentId, replyId: action.replyId });
          updateLocalComment(comment);
        }, "browser.error.commentRemove");
        return;
      case "resolve":
        void runLocalComment(
          async (calls) =>
            updateLocalComment(await calls.resolve({ commentId: action.commentId, resolved: action.resolved })),
          "browser.error.commentResolve",
        );
        return;
      case "edit":
        void runLocalComment(
          async (calls) =>
            updateLocalComment(await calls.updateText({ commentId: action.commentId, text: action.text })),
          "browser.error.commentEdit",
        );
        return;
      case "remove":
        void runLocalComment(async (calls) => {
          await calls.remove({ commentId: action.commentId });
          setLocalComments((state) =>
            state?.phase === "on"
              ? {
                  ...state,
                  comments: state.comments.filter((comment) => comment.id !== action.commentId),
                  threadCommentId: state.threadCommentId === action.commentId ? null : state.threadCommentId,
                  previewCommentId: state.previewCommentId === action.commentId ? null : state.previewCommentId,
                }
              : state,
          );
        }, "browser.error.commentRemove");
        return;
    }
  }

  let refreshRemoteComments: (() => void) | null = null;
  let remoteCommentPoints: readonly BrowserAnnotateComment[] = [];
  let remotePinPressed = false;

  function applyRemoteCommentState(tabId: string, snapshot: BrowserCommentStateSnapshot) {
    remoteCommentPoints = snapshot.active ? snapshot.comments : [];
    const pinPressed = remotePinPressed && snapshot.active && snapshot.pin !== null && !snapshot.paused;
    if (pinPressed || !snapshot.active) remotePinPressed = false;
    if (!snapshot.active) {
      takenBrowserTabIds.delete(tabId);
      localCommentRequest += 1;
      clearLocalPreview();
      setLocalComments(null);
      return;
    }
    setLocalComments((current) => {
      if (current?.phase !== "on" || current.tabId !== tabId) return current;
      if (snapshot.paused && !current.paused) clearLocalPreview();
      const onPageCommentIds = snapshot.comments.map((comment) => comment.id);
      const pin = snapshot.pin;
      let composePinId = current.composePinId;
      let composeOpen = current.composeOpen;
      let composeText = current.composeText;
      const resumed = current.paused && !snapshot.paused;
      if (pin === null) {
        composePinId = null;
        composeOpen = false;
        composeText = "";
      } else if (composePinId !== pin.id) {
        composePinId = pin.id;
        composeOpen = true;
        composeText = "";
      } else if (resumed || pinPressed) {
        composeOpen = true;
      }
      let threadCommentId = current.threadCommentId;
      let previewCommentId = current.previewCommentId;
      if (threadCommentId !== null && !current.comments.some((comment) => comment.id === threadCommentId))
        threadCommentId = null;
      if (previewCommentId !== null && !onPageCommentIds.includes(previewCommentId)) previewCommentId = null;
      const paused = snapshot.paused;
      if (composeOpen && !current.composeOpen) {
        threadCommentId = null;
        previewCommentId = null;
      }
      if (paused) {
        composeOpen = false;
        threadCommentId = null;
        previewCommentId = null;
      }
      return {
        ...current,
        pins: pin === null ? [] : [pin],
        onPageCommentIds,
        composePinId,
        composeOpen,
        composeText,
        threadCommentId,
        previewCommentId,
        paused,
        listOpen: paused ? false : current.listOpen,
        editing: paused ? false : current.editing,
        viewport:
          snapshot.scrollX !== null &&
          snapshot.scrollY !== null &&
          snapshot.viewportWidth !== null &&
          snapshot.viewportHeight !== null
            ? {
                scrollX: snapshot.scrollX,
                scrollY: snapshot.scrollY,
                viewportWidth: snapshot.viewportWidth,
                viewportHeight: snapshot.viewportHeight,
              }
            : current.viewport,
      };
    });
  }

  function subscribeRemoteComments(tabId: string) {
    const port = commentsPort();
    if (untrack(localComments)?.readOnly) {
      let stopped = false;
      const stopChanged = port.onChanged((change) => {
        if (stopped || change.agentId !== deps.props.agent?.id) return;
        void loadLocalComments(tabId);
        void loadAllComments();
      });
      return () => {
        stopped = true;
        stopChanged();
      };
    }
    let stopped = false;
    let busy = false;
    let failures = 0;
    let timer: number | null = null;
    const schedule = (delay: number) => {
      if (stopped) return;
      timer = window.setTimeout(read, delay);
    };
    const read = () => {
      if (busy || stopped) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      busy = true;
      void port
        .state(tabId)
        .then((state) => {
          failures = 0;
          if (!stopped) applyRemoteCommentState(tabId, state);
        })
        .catch(() => {
          failures += 1;
        })
        .finally(() => {
          busy = false;
          schedule(failures >= 3 ? 2_000 : BROWSER_COMMENT_POLL_INTERVAL_MS);
        });
    };
    refreshRemoteComments = read;
    const stopChanged = port.onChanged((change) => {
      if (stopped || change.agentId !== deps.props.agent?.id) return;
      void loadLocalComments(tabId);
      void loadAllComments();
      read();
    });
    read();
    return () => {
      stopped = true;
      refreshRemoteComments = null;
      if (timer !== null) window.clearTimeout(timer);
      stopChanged();
    };
  }

  const localCommentTabId = createMemo(() => {
    const state = localComments();
    return state?.phase === "on" ? state.tabId : null;
  });
  let localCommentsFullViewWasOpen = false;
  createEffect(browserExpandedOpen, (open) => {
    const closed = localCommentsFullViewWasOpen && !open;
    localCommentsFullViewWasOpen = open;
    if (!closed) return;
    if (untrack(localComments)?.phase === "on") void stopLocalComments();
  });
  createEffect(
    () => ({ agentId: deps.props.agent?.id ?? null, serverId: deps.props.server?.id ?? "local" }),
    (current, previous) => {
      if (!previous || (current.agentId === previous.agentId && current.serverId === previous.serverId)) return;
      if (untrack(localComments)?.phase === "on") void stopLocalComments();
    },
  );
  createEffect(
    () => activeBrowserTab()?.id ?? null,
    (tabId, previous) => {
      if (previous === undefined || tabId === previous) return;
      const state = untrack(localComments);
      if (state?.phase === "on" && state.tabId !== tabId) void stopLocalComments();
    },
  );
  createEffect(localCommentTabId, (tabId) => {
    if (tabId === null) return undefined;
    if (commentPortal() === "remote") return subscribeRemoteComments(tabId);
    const runtime = conversationRuntime(deps.props);
    const calls = commentsPort();
    let stopped = false;
    let busy = false;
    const read = () => {
      if (busy || stopped) return;
      busy = true;
      void runtime.browser
        .listAnnotateState(tabId)
        .then((state) => {
          if (!stopped)
            setLocalComments((current) =>
              current?.phase === "on" && current.tabId === tabId
                ? {
                    ...current,
                    pins: state.pins,
                    onPageCommentIds: state.comments.map((comment) => comment.id),
                  }
                : current,
            );
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    };
    const stopChanged = runtime.browser.onAnnotateChanged((change) => {
      if (stopped || change.tabId !== tabId) return;
      const onPageCommentIds = (change.comments ?? []).map((comment) => comment.id);
      setLocalComments((current) => {
        if (current?.phase !== "on" || current.tabId !== tabId) return current;
        const pins = change.pins;
        const keptPin = current.composePinId !== null && pins.some((pin) => pin.id === current.composePinId);
        let composePinId = keptPin ? current.composePinId : null;
        let composeOpen = keptPin ? current.composeOpen : false;
        let composeText = keptPin ? current.composeText : "";
        let threadCommentId = current.threadCommentId;
        let previewCommentId = current.previewCommentId;
        if (change.pinId !== null) {
          if (onPageCommentIds.includes(change.pinId)) {
            threadCommentId = change.pinId;
            previewCommentId = null;
            composeOpen = false;
            clearReplyDot(tabId, change.pinId);
          } else {
            const pin = pins.find((entry) => entry.id === change.pinId);
            if (pin) {
              if (composePinId !== pin.id) composeText = "";
              composePinId = pin.id;
              composeOpen = true;
              threadCommentId = null;
              previewCommentId = null;
            }
          }
        }
        return {
          ...current,
          pins,
          onPageCommentIds,
          composePinId,
          composeOpen,
          composeText,
          threadCommentId,
          previewCommentId,
          listOpen: current.listOpen,
        };
      });
      if (change.pinId !== null) clearLocalPreview();
    });
    const stopHover = runtime.browser.onAnnotateHover((hover) => {
      if (!stopped) handleLocalHover(tabId, hover);
    });
    const stopEnded = runtime.browser.onAnnotateEnded((ended) => {
      if (stopped || ended.tabId !== tabId) return;
      takenBrowserTabIds.delete(tabId);
      localCommentRequest += 1;
      clearLocalPreview();
      setLocalComments(null);
    });
    const stopPaused = runtime.browser.onAnnotatePaused((paused) => {
      if (stopped || paused.tabId !== tabId) return;
      clearLocalPreview();
      setLocalComments((current) => {
        if (current?.phase !== "on" || current.tabId !== tabId) return current;
        if (!paused.paused) return { ...current, paused: false };
        return {
          ...current,
          paused: true,
          composeOpen: false,
          threadCommentId: null,
          previewCommentId: null,
          listOpen: false,
          editing: false,
        };
      });
      if (!paused.paused) read();
    });
    const stopListClosed = runtime.browser.onAnnotateListClosed((closed) => {
      if (stopped || closed.tabId !== tabId) return;
      setLocalComments((current) =>
        current?.phase === "on" && current.tabId === tabId ? { ...current, listOpen: false } : current,
      );
    });
    const stopCommentChanged = calls?.onChanged((change) => {
      if (stopped || change.agentId !== deps.props.agent?.id) return;
      void loadLocalComments(tabId);
      void loadAllComments();
    });
    const stopAction = runtime.browserComment.onAction((action) => {
      if (!stopped) handleLocalCommentAction(tabId, action);
    });
    read();
    return () => {
      stopped = true;
      clearLocalPreview();
      stopChanged();
      stopHover();
      stopEnded();
      stopPaused();
      stopListClosed();
      stopCommentChanged?.();
      stopAction();
    };
  });

  const localCommentReadyTabId = createMemo(() => {
    const state = localComments();
    if (state?.phase !== "ready" || state.pending) return null;
    const tabId = state.tabId ?? activeBrowserTab()?.id;
    const tab = allBrowserTabs().find((entry) => entry.id === tabId);
    return tab && annotatePageShown(tab.url) ? tab.id : null;
  });
  createEffect(localCommentReadyTabId, (tabId) => {
    if (tabId !== null) void startLocalComments(tabId);
  });

  const localCommentPageKey = createMemo(() => {
    const tabId = localCommentTabId();
    const tab = allBrowserTabs().find((entry) => entry.id === tabId);
    return tab ? `${tab.id}\n${tab.url}` : null;
  });
  createEffect(localCommentPageKey, (key) => {
    if (key === null) return;
    const tabId = key.split("\n")[0] ?? "";
    if (tabId !== "") void loadLocalComments(tabId);
  });

  createEffect(
    () => {
      const state = localComments();
      let presentation: BrowserCommentPresentation | null = null;
      if (state?.phase === "on" && !state.paused && deps.props.server?.kind !== "remote") {
        const agentName = deps.props.agent?.name ?? null;
        if (state.threadCommentId !== null) {
          const comment = state.comments.find((item) => item.id === state.threadCommentId);
          if (comment)
            presentation = {
              kind: "thread",
              tabId: state.tabId ?? "",
              comment,
              number: localCommentNumber(state.comments, comment.id),
              agentName,
              agentAvatar: agentAvatar(),
              author: personAuthor(),
              accent: agentAccent(),
              floating: !state.onPageCommentIds.includes(comment.id),
              sendToAgent: state.sendToAgent,
            };
        } else if (state.composeOpen && state.composePinId !== null) {
          const pin = state.pins.find((item) => item.id === state.composePinId);
          if (pin)
            presentation = {
              kind: "compose",
              tabId: state.tabId ?? "",
              pinId: pin.id,
              label: annotatePinLabel(currentText().t, pin),
              text: untrack(() => state.composeText),
              agentName,
              agentAvatar: agentAvatar(),
              author: personAuthor(),
              accent: agentAccent(),
              sendToAgent: state.sendToAgent,
            };
        } else if (state.previewCommentId !== null) {
          const comment = state.comments.find((item) => item.id === state.previewCommentId);
          if (comment)
            presentation = {
              kind: "preview",
              tabId: state.tabId ?? "",
              comment,
              number: localCommentNumber(state.comments, comment.id),
              agentName,
              agentAvatar: agentAvatar(),
              author: personAuthor(),
              accent: agentAccent(),
            };
        }
      }
      const key =
        presentation === null
          ? null
          : presentation.kind === "compose"
            ? `compose:${presentation.pinId}:${presentation.label ?? ""}:${presentation.sendToAgent}:${presentation.accent ?? ""}`
            : `${presentation.kind}:${presentation.comment.id}:${presentation.comment.updatedAt}:${presentation.comment.replies.length}:${presentation.kind === "thread" ? presentation.sendToAgent : ""}:${presentation.accent ?? ""}`;
      return { key, presentation };
    },
    ({ key, presentation }) => {
      if (key === lastLocalPresentation) return;
      lastLocalPresentation = key;
      void conversationRuntime(deps.props)
        .browserComment.publishPresentation(presentation)
        .catch(() => undefined);
    },
  );

  let lastLocalPanel: string | null = null;
  createEffect(
    () => {
      const state = localComments();
      let panel: BrowserCommentListPresentation | null = null;
      if (state?.phase === "on" && !state.paused && state.listOpen && deps.props.server?.kind !== "remote") {
        panel = {
          kind: "list",
          tabId: state.tabId ?? "",
          rows: panelRows(state),
          agentName: deps.props.agent?.name ?? null,
          agentAvatar: agentAvatar(),
          author: personAuthor(),
          accent: agentAccent(),
          truncated: state.panelScope === "all" && state.allTruncated,
          scope: state.panelScope,
          includeResolved: state.panelIncludeResolved,
          selectedId: state.threadCommentId,
        };
      }
      const key =
        panel === null
          ? null
          : `panel:${panel.rows.map((row) => `${row.id}:${row.text}:${row.state}:${row.replies}:${row.answered}:${row.hasNewReply}:${row.page}`).join(",")}:${panel.truncated}:${panel.scope}:${panel.includeResolved}:${panel.selectedId ?? ""}:${panel.accent ?? ""}`;
      return { key, panel };
    },
    ({ key, panel }) => {
      if (key === lastLocalPanel) return;
      lastLocalPanel = key;
      void conversationRuntime(deps.props)
        .browserComment.publishPanel(panel)
        .catch(() => undefined);
    },
  );

  const ambientCommentKey = createMemo(() => {
    const tab = activeBrowserTab();
    if (!commentsAvailable() || !tab || !annotatePageShown(tab.url)) return null;
    return `${tab.id}\n${tab.url}`;
  });
  createEffect(ambientCommentKey, (key) => {
    if (key === null) {
      setAmbientComments(null);
      return undefined;
    }
    const tabId = key.split("\n")[0] ?? "";
    const calls = commentsPort();
    if (tabId === "") return undefined;
    let stopped = false;
    const read = () => {
      void calls
        .list(tabId)
        .then((comments) => {
          if (!stopped) setAmbientComments({ tabId, comments });
        })
        .catch(() => undefined);
    };
    const stopChanged = calls.onChanged((change) => {
      if (!stopped && change.agentId === deps.props.agent?.id) read();
    });
    read();
    return () => {
      stopped = true;
      stopChanged();
    };
  });

  const browserPageComments = () => {
    const state = localComments();
    if (!commentsAvailable()) return null;
    const ambient = ambientComments();
    const tabId = activeBrowserTab()?.id ?? null;
    const comments =
      state?.phase === "on" ? state.comments : ambient && ambient.tabId === tabId ? ambient.comments : [];
    return {
      active: state?.phase === "on",
      accent: agentAccent(),
      paused: state?.phase === "on" && state.paused,
      agentName: deps.props.agent?.name ?? "",
      canWrite: canWriteComments(),
      unresolvedCount: comments.filter((comment) => comment.state !== "resolved").length,
      draftCount: comments.filter((comment) => comment.state === "draft").length,
      rows:
        state?.phase === "on"
          ? localCommentRows(state)
          : comments.map((comment) => ({
              id: comment.id,
              number: localCommentNumber(comments, comment.id),
              page: comment.page,
              authorName: commentAuthorName(comment),
              text: comment.text,
              state: comment.state,
              replies: comment.replies.length,
              createdAt: comment.createdAt,
              onPage: true,
              own: commentIsOwn(comment),
              answered: commentAnswered(comment),
              hasNewReply: false,
            })),
    };
  };

  async function showBrowserCommentList() {
    if (!commentsAvailable() || teach()) return;
    if (!localComments()) await openLocalComments();
    setLocalComments((state) => (state ? { ...state, listOpen: !state.listOpen } : state));
  }

  function activeCommentTabId(): string | null {
    const state = untrack(localComments);
    return state?.phase === "on" ? state.tabId : null;
  }

  function performBrowserCommentAction(action: BrowserCommentAction) {
    const tabId = activeCommentTabId();
    if (tabId !== null) handleLocalCommentAction(tabId, action);
  }

  function setBrowserCommentComposeText(text: string) {
    const tabId = activeCommentTabId();
    const pinId = untrack(localComments)?.composePinId ?? null;
    if (tabId !== null && pinId !== null) handleLocalCommentAction(tabId, { type: "text", pinId, text });
  }

  function refreshBrowserComments() {
    refreshRemoteComments?.();
  }

  function pressBrowserCommentAt(point: { x: number; y: number }, frame: { width: number; height: number }) {
    const state = untrack(localComments);
    if (commentPortal() !== "remote" || state?.phase !== "on" || state.tabId === null) return;
    const viewport = state.viewport;
    if (viewport === null || frame.width <= 0 || frame.height <= 0) return;
    const documentPoint = {
      x: (point.x * viewport.viewportWidth) / frame.width + viewport.scrollX,
      y: (point.y * viewport.viewportHeight) / frame.height + viewport.scrollY,
    };
    const hit = remoteCommentPoints.findLast(
      ({ x, y }) => x !== undefined && y !== undefined && browserCommentMarkerContains({ x, y }, documentPoint),
    );
    remotePinPressed = hit === undefined;
    if (hit) openCommentThread(state.tabId, hit.id);
    else refreshRemoteComments?.();
  }

  const browserRemoteComments = () => {
    const state = localComments();
    if (commentPortal() !== "remote" || state?.phase !== "on") return null;
    return {
      tabId: state.tabId ?? "",
      paused: state.paused,
      pins: state.pins,
      comments: state.comments,
      allComments: state.allComments,
      onPageCommentIds: state.onPageCommentIds,
      points: remoteCommentPoints,
      composePinId: state.composePinId,
      composeOpen: state.composeOpen,
      composeText: state.composeText,
      threadCommentId: state.threadCommentId,
      previewCommentId: state.previewCommentId,
      listOpen: state.listOpen,
      viewport: state.viewport,
      rows: panelRows(state),
      pageRows: localCommentRows(state),
      panelScope: state.panelScope,
      panelIncludeResolved: state.panelIncludeResolved,
      allTruncated: state.allTruncated,
      sendToAgent: state.sendToAgent,
      canWrite: !state.readOnly && canWriteComments(),
      readOnly: state.readOnly,
      agentName: deps.props.agent?.name ?? "",
      agentAvatar: agentAvatar(),
      accent: agentAccent(),
      author: personAuthor(),
      isOwn: commentIsOwn,
      isOwnReply: commentReplyIsOwn,
      canRemoveThread: commentCanRemoveThread,
    };
  };

  return {
    browserTeach,
    canTeachBrowserTask,
    openBrowserTeach,
    closeBrowserTeach,
    startBrowserTeach,
    stopBrowserTeach,
    browserPageComments,
    browserRemoteComments,
    showBrowserCommentList,
    toggleBrowserComments: toggleLocalComments,
    selectBrowserComment: selectLocalComment,
    canAnnotateBrowserPage,
    openBrowserComments: openLocalComments,
    performBrowserCommentAction,
    refreshBrowserComments,
    pressBrowserCommentAt,
    hoverBrowserCommentAt,
    leaveBrowserCommentHover,
    setBrowserCommentComposeText,
    browserInteractionAvailable,
    browserSidebarOpen,
    browserExpandedOpen,
    browserPipOpen,
    screenOpen,
    allBrowserTabs,
    browserTabs,
    activeBrowserTab,
    browserTakeoverTab,
    browserTakeoverPreview,
    browserTakeoverResolution,
    respondToBrowserTakeover,
    openBrowserTakeoverTab,
    openWaitingAgent,
    canOpenBrowserTakeoverTab,
    browserTabNotice,
    noticeBrowserTabs,
    localSignIn: {
      state: localSignIn,
      canStart: canSignInLocally,
      start: startLocalSignIn,
      canStartForTakeover: canSignInTakeoverLocally,
      startForTakeover: signInTakeoverTabLocally,
      blockedTakeover: blockedTakeoverSignIn,
      needsDesktopForTakeover: takeoverNeedsDesktopSignIn,
      reopen: openLocalSignInWindow,
      finish: () => finishLocalSignIn(),
      cancel: cancelLocalSignIn,
    },
    activeBrowserControl,
    actingBrowserControl,
    browserControlAgent,
    browserControlForTab,
    browserControllerForTab,
    openBrowserAddress,
    closeBrowserTab,
    activateBrowserTab,
    showBrowserTabOf,
    browserTabOwner,
    reloadBrowserTab,
    stopBrowserTab,
    answerBrowserPermission,
    permissionAnswerPending,
    answerBrowserHttpSignIn,
    navigateBrowserTab,
    takeBrowserControl,
    releaseBrowserControl,
  };
}
