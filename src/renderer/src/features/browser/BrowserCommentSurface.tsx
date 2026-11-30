import {
  BROWSER_COMMENT_LIMITS,
  type BrowserCommentAction,
  type BrowserCommentComposePresentation,
  type BrowserCommentListPresentation,
  type BrowserCommentListRow,
  type BrowserCommentPresentation,
  type BrowserCommentPreviewPresentation,
  type BrowserCommentThreadPresentation,
  browserCommentPresentationId,
  type PageComment,
} from "@openbot/contracts/ipc";
import {
  BrowserCommentComposeCard,
  type BrowserCommentDictation,
  BrowserCommentListCard,
  BrowserCommentPreviewCard,
  BrowserCommentThreadCard,
} from "@openbot/ui/features/browser/BrowserCommentCard";
import { createSignal, Match, onSettled, Switch } from "solid-js";
import { browserCommentViewHeight } from "../conversation/browser-comment-state";
import { browserCommentPort } from "./browser-comment-port";
import { createBrowserCommentVoice } from "./browser-comment-voice";

type SurfaceView = "card" | "panel";

function composeOf(presentation: BrowserCommentPresentation | null): BrowserCommentComposePresentation | null {
  return presentation?.kind === "compose" ? presentation : null;
}

function threadOf(presentation: BrowserCommentPresentation | null): BrowserCommentThreadPresentation | null {
  return presentation?.kind === "thread" ? presentation : null;
}

function previewOf(presentation: BrowserCommentPresentation | null): BrowserCommentPreviewPresentation | null {
  return presentation?.kind === "preview" ? presentation : null;
}

function composeVoiceKey(pinId: string): string {
  return `compose:${pinId}`;
}

function replyVoiceKey(commentId: string): string {
  return `reply:${commentId}`;
}

function voiceKeyOf(presentation: BrowserCommentPresentation | null): string | null {
  if (presentation?.kind === "compose") return composeVoiceKey(presentation.pinId);
  if (presentation?.kind === "thread") return replyVoiceKey(presentation.comment.id);
  return null;
}

function surfaceView(): SurfaceView {
  return new URLSearchParams(window.location.search).get("view") === "panel" ? "panel" : "card";
}

let lastScope: "page" | "all" = "page";
let lastIncludeResolved = false;

export function BrowserCommentSurface() {
  const view = surfaceView();
  const [presentation, setPresentation] = createSignal<BrowserCommentPresentation | null>(null);
  const [panel, setPanel] = createSignal<BrowserCommentListPresentation | null>(null);
  const [composeText, setComposeText] = createSignal("");
  const [replyDrafts, setReplyDrafts] = createSignal<Readonly<Record<string, string>>>({});
  const [voiceErrors, setVoiceErrors] = createSignal<Readonly<Record<string, string | null>>>({});
  const [scope, setScope] = createSignal<"page" | "all">(lastScope);
  const [includeResolved, setIncludeResolved] = createSignal(lastIncludeResolved);
  const [modalOpen, setModalOpen] = createSignal(false);
  const voice = createBrowserCommentVoice();
  let received = false;
  let panelReceived = false;
  let host: HTMLDivElement | undefined;
  let frame = 0;
  let lastHeight = -1;
  let lastKey: string | null = null;

  function setVoiceError(key: string, message: string | null) {
    setVoiceErrors((current) => ({ ...current, [key]: message }));
  }

  function voiceErrorFor(key: string): string | null {
    return voiceErrors()[key] ?? null;
  }

  function dictationFor(key: string, start: () => void): BrowserCommentDictation {
    const phase = voice.phase;
    const own = voice.targetKey === key;
    return {
      phase: own ? phase : "idle",
      elapsedSeconds: voice.elapsedSeconds,
      modelProgress: voice.modelProgress,
      blocked: phase !== "idle" && !own,
      onStart: start,
      onCancel: voice.onCancel,
      onFinish: voice.onFinish,
    };
  }

  function startComposeVoice(pinId: string) {
    const key = composeVoiceKey(pinId);
    voice.onStart({
      key,
      draft: () => composeText(),
      setDraft: (text) => {
        const current = presentation();
        if (current?.kind === "compose" && current.pinId === pinId) changeComposeText(text);
      },
      showError: (message) => setVoiceError(key, message),
    });
  }

  function startReplyVoice(comment: PageComment) {
    const key = replyVoiceKey(comment.id);
    voice.onStart({
      key,
      draft: () => replyDrafts()[comment.id] ?? "",
      setDraft: (text) => replyText(comment, text),
      showError: (message) => setVoiceError(key, message),
    });
  }

  function apply(next: BrowserCommentPresentation | null) {
    if (voice.phase !== "idle" && voice.targetKey !== voiceKeyOf(next)) voice.onCancel();
    received = true;
    if (next === null) {
      lastKey = null;
      setPresentation(null);
      schedule();
      return;
    }
    const key = `${next.kind}:${browserCommentPresentationId(next)}`;
    if (lastKey !== key) lastHeight = -1;
    if (next.kind === "compose" && (lastKey === null || lastKey !== key)) {
      setComposeText(next.text);
    }
    lastKey = key;
    setPresentation(next);
    schedule();
  }

  function applyPanel(next: BrowserCommentListPresentation | null) {
    panelReceived = true;
    if (next === null) {
      setPanel(null);
      schedule();
      return;
    }
    if (next.scope !== undefined) {
      lastScope = next.scope;
      setScope(next.scope);
    }
    if (next.includeResolved !== undefined) {
      lastIncludeResolved = next.includeResolved;
      setIncludeResolved(next.includeResolved);
    }
    lastHeight = -1;
    setPanel(next);
    schedule();
  }

  function perform(action: BrowserCommentAction) {
    void browserCommentPort()
      .browserComment.performAction(action)
      .catch(() => undefined);
  }

  function close() {
    voice.onCancel();
    lastKey = null;
    setPresentation(null);
    setPanel(null);
    schedule();
  }

  function changeComposeText(value: string) {
    const next = value.slice(0, BROWSER_COMMENT_LIMITS.text);
    setComposeText(next);
    const current = presentation();
    if (current?.kind === "compose") perform({ type: "text", pinId: current.pinId, text: next });
  }

  function submitCompose() {
    const current = presentation();
    if (current?.kind !== "compose") return;
    if (voice.phase !== "idle") return;
    if (composeText().trim().length === 0) {
      perform({ type: "cancel", pinId: current.pinId });
    } else {
      perform({ type: "submit", pinId: current.pinId, text: composeText() });
    }
    close();
  }

  function cancelCompose() {
    const current = presentation();
    if (current?.kind === "compose") perform({ type: "cancel", pinId: current.pinId });
    close();
  }

  function dismissCompose() {
    perform({ type: "close" });
    close();
  }

  function replyText(comment: PageComment, text: string) {
    const next = text.slice(0, BROWSER_COMMENT_LIMITS.text);
    setReplyDrafts((drafts) => ({ ...drafts, [comment.id]: next }));
  }

  function sendReply(comment: PageComment) {
    if (voice.phase !== "idle") return;
    const text = (replyDrafts()[comment.id] ?? "").trim();
    if (text.length === 0) return;
    perform({ type: "reply", commentId: comment.id, text });
    setReplyDrafts((drafts) => ({ ...drafts, [comment.id]: "" }));
  }

  function measure() {
    frame = 0;
    const current = view === "panel" ? panel() : presentation();
    if (current === null) return;
    const card = host?.firstElementChild;
    const cardHeight = card instanceof HTMLElement ? card.getBoundingClientRect().bottom : 0;
    const menuHeights = [...document.querySelectorAll<HTMLElement>(".ui-action-menu")].map(
      (menu) => menu.getBoundingClientRect().bottom,
    );
    const next = browserCommentViewHeight(cardHeight, menuHeights, current.maxHeight ?? BROWSER_COMMENT_LIMITS.height);
    if (next === lastHeight) return;
    lastHeight = next;
    void browserCommentPort()
      .browserComment.setHeight(next)
      .catch(() => undefined);
  }

  function schedule() {
    if (frame === 0) frame = requestAnimationFrame(measure);
  }

  function selectedThreadId(): string | null {
    const current = presentation();
    return current?.kind === "list" ? (current.selectedId ?? null) : null;
  }

  function filter(nextScope: "page" | "all", nextIncludeResolved: boolean) {
    lastScope = nextScope;
    lastIncludeResolved = nextIncludeResolved;
    setScope(nextScope);
    setIncludeResolved(nextIncludeResolved);
    perform({ type: "panelFilter", scope: nextScope, includeResolved: nextIncludeResolved });
  }

  onSettled(() => {
    const port = browserCommentPort();
    const stop = port.browserComment.onPresentation(apply);
    const stopPanel = port.browserComment.onPanel(applyPanel);
    if (view === "panel") {
      void port.browserComment
        .getPanel()
        .then((current) => {
          if (!panelReceived) applyPanel(current);
        })
        .catch(() => undefined);
    } else {
      void port.browserComment
        .getPresentation()
        .then((current) => {
          if (!received) apply(current);
        })
        .catch(() => undefined);
    }
    const resize = new ResizeObserver(schedule);
    if (host) resize.observe(host);
    const mutation = new MutationObserver(schedule);
    mutation.observe(document.body, { childList: true, subtree: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target;
      if (target instanceof Element && target.closest(".ui-action-menu")) return;
      if (modalOpen()) return;
      if (voice.phase !== "idle") {
        event.preventDefault();
        voice.onCancel();
        return;
      }
      if (view === "panel") {
        if (panel() === null) return;
        event.preventDefault();
        perform({ type: "close" });
        close();
        return;
      }
      if (presentation()?.kind !== "thread") return;
      event.preventDefault();
      perform({ type: "close" });
      close();
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("keydown", onKeyDown);
    schedule();
    return () => {
      stop();
      stopPanel();
      resize.disconnect();
      mutation.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("keydown", onKeyDown);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  });

  return (
    <div class="browser-comment-surface" data-view={view}>
      <div
        class="browser-comment-card-host"
        data-modal={modalOpen() ? "" : undefined}
        ref={(element) => (host = element)}
      >
        <Switch>
          <Match when={view === "card" && composeOf(presentation())}>
            {(compose) => (
              <BrowserCommentComposeCard
                label={compose().label}
                text={composeText()}
                agentName={compose().agentName ?? ""}
                agentAvatar={compose().agentAvatar ?? null}
                author={compose().author ?? null}
                accent={compose().accent ?? null}
                sendToAgent={compose().sendToAgent ?? true}
                maxHeight={compose().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                onText={changeComposeText}
                onSendToAgent={(value) => perform({ type: "sendToAgent", value })}
                onSubmit={submitCompose}
                onCancel={cancelCompose}
                onClose={dismissCompose}
                voice={dictationFor(composeVoiceKey(compose().pinId), () => startComposeVoice(compose().pinId))}
                voiceError={voiceErrorFor(composeVoiceKey(compose().pinId))}
              />
            )}
          </Match>
          <Match when={view === "card" && threadOf(presentation())}>
            {(thread) => (
              <BrowserCommentThreadCard
                comment={thread().comment}
                number={thread().number}
                agentName={thread().agentName ?? null}
                agentAvatar={thread().agentAvatar ?? null}
                author={thread().author ?? null}
                accent={thread().accent ?? null}
                maxHeight={thread().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                reply={replyDrafts()[thread().comment.id] ?? ""}
                sendToAgent={thread().sendToAgent ?? true}
                onReplyText={(text) => replyText(thread().comment, text)}
                onReply={() => sendReply(thread().comment)}
                onSendToAgent={(value) => perform({ type: "sendToAgent", value })}
                voice={dictationFor(replyVoiceKey(thread().comment.id), () => startReplyVoice(thread().comment))}
                voiceError={voiceErrorFor(replyVoiceKey(thread().comment.id))}
                onEditComment={(text) => perform({ type: "edit", commentId: thread().comment.id, text })}
                onEditReply={(replyId, text) =>
                  perform({ type: "editReply", commentId: thread().comment.id, replyId, text })
                }
                onRemoveComment={() => {
                  perform({ type: "remove", commentId: thread().comment.id });
                  close();
                }}
                onRemoveReply={(replyId) => perform({ type: "removeReply", commentId: thread().comment.id, replyId })}
                onResolve={(resolved) => perform({ type: "resolve", commentId: thread().comment.id, resolved })}
                onClose={() => {
                  perform({ type: "close" });
                  close();
                }}
                onDeleteOpen={(open) => {
                  setModalOpen(open);
                  void browserCommentPort()
                    .browserComment.setModal(open)
                    .catch(() => undefined);
                }}
              />
            )}
          </Match>
          <Match when={view === "panel" && panel()}>
            {(list) => (
              <BrowserCommentListCard
                rows={list().rows}
                agentName={list().agentName ?? ""}
                agentAvatar={list().agentAvatar ?? null}
                author={list().author ?? null}
                accent={list().accent ?? null}
                selectedId={selectedThreadId()}
                scope={scope()}
                includeResolved={includeResolved()}
                truncated={list().truncated === true}
                maxHeight={list().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                onFilter={filter}
                onSelect={(commentId) => perform({ type: "select", commentId })}
                onResolve={(row: BrowserCommentListRow, resolved) =>
                  perform({ type: "resolve", commentId: row.id, resolved })
                }
                onEdit={(row) => perform({ type: "select", commentId: row.id })}
                onRemove={(row) => perform({ type: "select", commentId: row.id })}
                onSendDrafts={() => perform({ type: "sendDrafts" })}
                onClose={() => {
                  perform({ type: "close" });
                  close();
                }}
              />
            )}
          </Match>
          <Match when={view === "card" && previewOf(presentation())}>
            {(preview) => (
              <BrowserCommentPreviewCard
                comment={preview().comment}
                number={preview().number}
                agentName={preview().agentName ?? null}
                agentAvatar={preview().agentAvatar ?? null}
                author={preview().author ?? null}
                accent={preview().accent ?? null}
                maxHeight={preview().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
              />
            )}
          </Match>
        </Switch>
      </div>
    </div>
  );
}
