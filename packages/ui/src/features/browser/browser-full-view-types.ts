import type { BrowserControlSession, BrowserTab, BrowserTabAgent, BrowserTabLabel } from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";
import type { JSX } from "@solidjs/web";
import type { BrowserViewRuntime } from "./BrowserLiveView";
import type { BrowserPageMenu } from "./browser-page-cover";
import type { BrowserHistoryEntry } from "./browser-suggestions";
import type { BrowserShortcutPlatform } from "./browser-view-shortcuts";

export type { BrowserTabLabel } from "@openbot/contracts/ipc";

export interface BrowserTeachBarProps {
  agentName: string;
  startedAt: number | null;
  pending: boolean;
  onStart: () => void;
  onSave: () => void;
  onClose: () => void;
}

export const BROWSER_ANNOTATE_NOTE_MAX_CHARACTERS = 2_000;

export interface BrowserAnnotatePinView {
  id: string;
  role?: string | undefined;
  name?: string | undefined;
}

export interface BrowserAnnotateBarProps {
  agentName: string;
  active: boolean;
  pending: boolean;
  pins: readonly BrowserAnnotatePinView[];
  notes: Readonly<Record<string, string>>;
  onStart: () => void;
  onNote: (pinId: string, note: string) => void;
  onRemove: (pinId: string) => void;
  onSend: () => void;
  onClose: () => void;
}

export interface BrowserCommentRow {
  id: string;
  number: number;
  page: string;
  text: string;
  state: "draft" | "sent" | "resolved";
  replies: number;
  createdAt: string;
  onPage: boolean;
  answered: boolean;
  hasNewReply: boolean;
}

export interface BrowserCommentsProps {
  active: boolean;
  accent: string | null;
  paused: boolean;
  agentName: string;
  unresolvedCount: number;
  draftCount: number;
  rows: readonly BrowserCommentRow[];
  onToggle: () => void;
  onShowList: () => void;
  onSelect: (commentId: string) => void;
}

export interface BrowserFullViewProps {
  open: boolean;
  pane?: boolean | undefined;
  coveringMenus?: readonly (BrowserPageMenu | undefined)[] | undefined;
  onOpenFullView?: (() => void) | undefined;
  tabs: readonly BrowserTab[];
  activeTab: BrowserTab | undefined;
  history: readonly BrowserHistoryEntry[];
  canReopen: boolean;
  controlForTab: (tab: BrowserTab) => BrowserControlSession | undefined;
  controllerForTab: (tab: BrowserTab) => BrowserTabAgent | undefined;
  ownerForTab: (tab: BrowserTab) => BrowserTabAgent | undefined;
  profileForTab?: ((tab: BrowserTab) => BrowserTabLabel | undefined) | undefined;
  onActivateTab: (tabId: string) => void;
  onCloseTabs: (tabIds: readonly string[]) => void;
  onNewTab: (afterId?: string) => Promise<unknown>;
  onDuplicateTab: (tabId: string) => void;
  onMoveTab: (tabId: string, index: number) => void;
  onReopenTab: () => void;
  onReload: (tabId: string) => void;
  onStop: (tabId: string) => void;
  onAnnotate?: (() => void) | undefined;
  annotateInPageMenu?: boolean | undefined;
  onNavigate: (tabId: string, direction: "back" | "forward") => void;
  onOpenAddress: (url: string, tabId: string | undefined) => void;
  onSurface: (element: HTMLDivElement | undefined) => void;
  liveViewTabId: string | null;
  liveViewRuntime: BrowserViewRuntime;
  liveViewClipboard: boolean;
  canCloseTabs?: boolean;
  canEnterPip?: boolean;
  canOpenWindow?: boolean;
  detached?: boolean;
  onBack: () => void;
  onEnterPip: () => void;
  onOpenWindow?: (() => void) | undefined;
  onSignInLocally?: ((tabId: string) => void) | undefined;
  onHttpSignIn?: ((tabId: string, answer: { username: string; password: string } | null) => Promise<void>) | undefined;
  macWindowControls?: boolean;
  shortcuts?: BrowserShortcutPlatform | undefined;
  teach?: BrowserTeachBarProps | undefined;
  annotate?: BrowserAnnotateBarProps | undefined;
  comments?: BrowserCommentsProps | undefined;
  dock?: JSX.Element;
  dialogs?: JSX.Element;
}

export function browserTabStoppable(tab: BrowserTab | undefined): boolean {
  return tab?.loading === true && tab.canGoBack !== undefined;
}

export function browserTabProfileLabel(t: AppTranslate, profile: BrowserTabLabel): string {
  if (profile.name === null) return t("browser.profiles.agentTabLabel");
  return profile.proxy === undefined
    ? t("browser.profiles.tabLabel", { name: profile.name })
    : t("browser.profiles.tabLabelProxy", { name: profile.name, proxy: profile.proxy });
}
