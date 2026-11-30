import { toast } from "@openbot/ui";
import BrowserFullView from "@openbot/ui/features/browser/BrowserFullView";
import BrowserLocalSignInDialog from "@openbot/ui/features/browser/BrowserLocalSignInDialog";
import type { BrowserPageMenu } from "@openbot/ui/features/browser/browser-page-cover";
import { useText } from "@openbot/ui/text";
import { createMemo, onCleanup, Show } from "solid-js";
import { browserSessionHistory, canReopenBrowserTab } from "../browser/browser-tab-session";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { BrowserDockAdapter } from "./BrowserDockAdapter";
import { browserAnnotateFiles, browserAnnotateText } from "./browser-annotate-message";
import { createBrowserFullViewControls } from "./browser-full-view-controls";
import { browserTeachFile, browserTeachSteps } from "./browser-teach-message";
import { conversationPort } from "./conversation-port";
import { useConversationViewScope } from "./conversation-scope";

export interface BrowserPaneMode {
  open: boolean;
  coveringMenus: readonly (BrowserPageMenu | undefined)[];
}

export default function BrowserFullViewAdapter(adapter: { pane?: BrowserPaneMode | undefined }) {
  const {
    props,
    activeBrowserTab,
    browserControlForTab,
    browserControllerForTab,
    browserExpandedOpen,
    browserTabOwner,
    navigateBrowserTab,
    openBrowserAddress,
    browserCanDetach,
    openBrowserWindow,
    reloadBrowserTab,
    stopBrowserTab,
    answerBrowserHttpSignIn,
    setActiveRightPanel,
    setBrowserSurfaceElement,
    setBrowserPaneSurfaceElement,
    releaseBrowserPaneSurface,
    showBrowserPip,
    localSignIn,
    browserTeach,
    closeBrowserTeach,
    startBrowserTeach,
    stopBrowserTeach,
    browserAnnotate,
    browserPageComments,
    showBrowserCommentList,
    toggleBrowserComments,
    selectBrowserComment,
    canAnnotateBrowserPage,
    openBrowserAnnotate,
    closeBrowserAnnotate,
    startBrowserAnnotate,
    stopBrowserAnnotate,
    setBrowserAnnotateNote,
    removeBrowserAnnotatePin,
    sendCardFiles,
    addPageText,
  } = useConversationViewScope();
  const { t } = useText();
  const controls = createBrowserFullViewControls();
  const windowOpener = () => (browserCanDetach() ? openBrowserWindow : undefined);

  async function saveTeach() {
    const steps = await stopBrowserTeach(true);
    if (!steps) return;
    const message = t("browser.teach.message");
    if (await sendCardFiles(message, [browserTeachFile(t, steps)])) return;
    addPageText(`${message}\n\n${browserTeachSteps(t, steps)}`);
  }
  const teach = createMemo(() => {
    const current = browserTeach();
    const name = props.agent?.name;
    if (!current || name === undefined) return undefined;
    return {
      agentName: name,
      pending: current.pending,
      startedAt: current.phase === "recording" ? current.startedAt : null,
      onStart: () => void startBrowserTeach(),
      onSave: () => void saveTeach(),
      onClose: () => (current.phase === "recording" ? void stopBrowserTeach(false) : closeBrowserTeach()),
    };
  });

  function hasAnnotateNote(notes: Record<string, string>) {
    return Object.values(notes).some((note) => note.trim().length > 0);
  }
  async function saveAnnotate() {
    const current = browserAnnotate();
    if (!current) return;
    if (!hasAnnotateNote(current.notes)) {
      toast(t("browser.annotate.emptyNotes"));
      return;
    }
    const capture = await stopBrowserAnnotate(true);
    if (!capture) return;
    if (!hasAnnotateNote(capture.notes)) {
      toast(t("browser.annotate.emptyNotes"));
      return;
    }
    const message = t("browser.annotate.message");
    if (await sendCardFiles(message, browserAnnotateFiles(t, capture.result, capture.notes))) return;
    addPageText(`${message}\n\n${browserAnnotateText(t, capture.result, capture.notes)}`);
  }
  const comments = createMemo(() => {
    const current = browserPageComments();
    if (!current) return undefined;
    return {
      active: current.active,
      accent: current.accent,
      paused: current.paused,
      agentName: current.agentName,
      unresolvedCount: current.unresolvedCount,
      draftCount: current.draftCount,
      rows: current.rows,
      onToggle: () => void toggleBrowserComments(),
      onShowList: () => void showBrowserCommentList(),
      onSelect: (commentId: string) => void selectBrowserComment(commentId),
    };
  });
  const annotate = createMemo(() => {
    const current = browserAnnotate();
    const name = props.agent?.name;
    if (!current || name === undefined || props.server?.kind !== "remote") return undefined;
    return {
      agentName: name,
      active: current.phase === "annotating",
      pending: current.pending,
      pins: current.pins,
      notes: current.notes,
      onStart: () => void startBrowserAnnotate(),
      onNote: (pinId: string, note: string) => setBrowserAnnotateNote(pinId, note),
      onRemove: (pinId: string) => void removeBrowserAnnotatePin(pinId),
      onSend: () => void saveAnnotate(),
      onClose: () => (current.phase === "annotating" ? void stopBrowserAnnotate(false) : closeBrowserAnnotate()),
    };
  });

  let paneSurface: HTMLDivElement | undefined;
  const setPaneSurface = (element: HTMLDivElement | undefined) => {
    paneSurface = element;
    setBrowserPaneSurfaceElement(element);
  };
  if (adapter.pane) onCleanup(() => releaseBrowserPaneSurface(paneSurface));
  else onCleanup(localSignIn.cancel);
  const full = () => adapter.pane === undefined;

  return (
    <BrowserFullView
      open={adapter.pane ? adapter.pane.open : browserExpandedOpen()}
      pane={adapter.pane !== undefined}
      coveringMenus={adapter.pane?.coveringMenus}
      macWindowControls={props.platform === "darwin"}
      shortcuts={props.runtime || !full() ? undefined : props.platform === "darwin" ? "mac" : "pc"}
      tabs={controls.tabs()}
      activeTab={activeBrowserTab()}
      history={browserSessionHistory(controls.serverId())}
      canReopen={canReopenBrowserTab(controls.serverId())}
      controlForTab={browserControlForTab}
      controllerForTab={browserControllerForTab}
      ownerForTab={browserTabOwner}
      profileForTab={controls.profileForTab}
      onActivateTab={controls.activateTab}
      onCloseTabs={controls.closeTabs}
      onNewTab={controls.newTab}
      onDuplicateTab={controls.duplicateTab}
      onMoveTab={controls.moveTab}
      onReopenTab={controls.reopenTab}
      onReload={(tabId) => void reloadBrowserTab(tabId)}
      onStop={(tabId) => void stopBrowserTab(tabId)}
      onAnnotate={canAnnotateBrowserPage() ? () => void openBrowserAnnotate() : undefined}
      annotateInPageMenu={props.server?.kind === "remote"}
      onNavigate={(tabId, direction) => void navigateBrowserTab(tabId, direction)}
      onOpenAddress={(url, tabId) => void openBrowserAddress(url, tabId === undefined)}
      canEnterPip={browserCanDetach()}
      canOpenWindow={browserCanDetach()}
      onSurface={full() ? setBrowserSurfaceElement : setPaneSurface}
      liveViewTabId={
        props.server?.kind === "remote" && serverSupportsCapability(props.server, "browser-view")
          ? (activeBrowserTab()?.id ?? null)
          : null
      }
      liveViewRuntime={props.browserRuntime ?? conversationPort().browser}
      liveViewClipboard={serverSupportsCapability(props.server, "browser-view-clipboard")}
      onBack={() => setActiveRightPanel("browser")}
      onOpenFullView={full() ? undefined : () => setActiveRightPanel("browser-expanded")}
      onEnterPip={props.runtime ? () => undefined : showBrowserPip}
      onOpenWindow={windowOpener()}
      onSignInLocally={full() && localSignIn.canStart(activeBrowserTab()) ? localSignIn.start : undefined}
      onHttpSignIn={
        props.server?.kind !== "remote" || serverSupportsCapability(props.server, "browser-http-sign-in")
          ? answerBrowserHttpSignIn
          : undefined
      }
      teach={full() ? teach() : undefined}
      annotate={full() ? annotate() : undefined}
      comments={full() ? comments() : undefined}
      dock={
        <Show when={full()}>
          <BrowserDockAdapter tab={activeBrowserTab()} overlay={!props.runtime && props.server?.kind === "local"} />
        </Show>
      }
      dialogs={
        <Show when={full() && localSignIn.state()}>
          {(current) => (
            <BrowserLocalSignInDialog
              open
              site={current().site}
              server={props.server?.name ?? ""}
              windowOpen={current().windowOpen}
              pending={current().pending}
              error={current().error}
              onReopen={() => localSignIn.reopen(current().tabId, current().url)}
              onCancel={localSignIn.cancel}
              onDone={localSignIn.finish}
            />
          )}
        </Show>
      }
    />
  );
}
