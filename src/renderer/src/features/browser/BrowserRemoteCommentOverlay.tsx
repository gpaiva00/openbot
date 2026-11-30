import {
  BROWSER_COMMENT_LIMITS,
  type BrowserCommentAction,
  type BrowserCommentAvatar,
  type BrowserCommentListRow,
  type PageComment,
  type PageCommentReply,
} from "@openbot/contracts/ipc";
import {
  BrowserCommentComposeCard,
  type BrowserCommentDictation,
  BrowserCommentListCard,
  BrowserCommentPreviewCard,
  BrowserCommentThreadCard,
} from "@openbot/ui/features/browser/BrowserCommentCard";
import {
  type BrowserCommentCanvasRect,
  browserCommentCardOrigin,
} from "@openbot/ui/features/browser/browser-comment-layout";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, onCleanup, onSettled, Show, untrack } from "solid-js";
import { pageCommentNumber } from "../conversation/browser-annotate-message";
import { createBrowserCommentVoice } from "./browser-comment-voice";

export interface BrowserRemoteCommentsView {
  tabId: string;
  paused: boolean;
  pins: readonly { id: string; x: number; y: number; role?: string | undefined; name?: string | undefined }[];
  comments: readonly PageComment[];
  allComments: readonly PageComment[];
  onPageCommentIds: readonly string[];
  points: readonly { id: string; x?: number | undefined; y?: number | undefined }[];
  composePinId: string | null;
  composeOpen: boolean;
  composeText: string;
  threadCommentId: string | null;
  previewCommentId: string | null;
  listOpen: boolean;
  viewport: {
    scrollX: number;
    scrollY: number;
    viewportWidth: number;
    viewportHeight: number;
  } | null;
  rows: readonly BrowserCommentListRow[];
  pageRows: readonly BrowserCommentListRow[];
  panelScope: "page" | "all";
  panelIncludeResolved: boolean;
  allTruncated: boolean;
  sendToAgent: boolean;
  canWrite: boolean;
  readOnly: boolean;
  agentName: string;
  agentAvatar: BrowserCommentAvatar | null;
  accent: string | null;
  author: { name: string; avatar?: BrowserCommentAvatar | null | undefined } | null;
  isOwn: (comment: PageComment) => boolean;
  isOwnReply: (reply: PageCommentReply) => boolean;
  canRemoveThread: (comment: PageComment) => boolean;
}

export interface BrowserRemoteCommentOverlayProps {
  view: BrowserRemoteCommentsView;
  onAction: (action: BrowserCommentAction) => void;
  onComposeText: (text: string) => void;
  voiceEnabled: boolean;
}

function composeVoiceKey(pinId: string): string {
  return `compose:${pinId}`;
}

function replyVoiceKey(commentId: string): string {
  return `reply:${commentId}`;
}

export function BrowserRemoteCommentOverlay(props: BrowserRemoteCommentOverlayProps) {
  let container: HTMLDivElement | undefined;
  let canvas: HTMLCanvasElement | null = null;
  let canvasObserver: ResizeObserver | undefined;
  let surfaceObserver: ResizeObserver | undefined;
  const [rect, setRect] = createSignal<BrowserCommentCanvasRect | null>(null);
  const [cardSize, setCardSize] = createSignal({ width: 360, height: 340 });
  const [replyDrafts, setReplyDrafts] = createSignal<Readonly<Record<string, string>>>({});
  const [voiceErrors, setVoiceErrors] = createSignal<Readonly<Record<string, string | null>>>({});
  let modalOpen = false;
  const voice = untrack(() => props.voiceEnabled) ? createBrowserCommentVoice() : null;

  const commentOf = (commentId: string | null) =>
    commentId === null
      ? undefined
      : (props.view.comments.find((comment) => comment.id === commentId) ??
        props.view.allComments.find((comment) => comment.id === commentId));

  const pin = () => props.view.pins.find((entry) => entry.id === props.view.composePinId);
  const preview = () => commentOf(props.view.previewCommentId);
  const thread = () => commentOf(props.view.threadCommentId);
  const viewport = () => props.view.viewport;

  const maxHeight = () => {
    const bounds = rect();
    return Math.max(160, Math.floor(Math.min((bounds?.height ?? 600) * 0.8, (bounds?.height ?? 600) - 16)));
  };

  function measure() {
    if (!container) return;
    const found = container.parentElement?.querySelector("canvas") ?? null;
    if (found !== canvas) {
      canvas = found;
      canvasObserver?.disconnect();
      canvasObserver = undefined;
      if (canvas) {
        canvasObserver = new ResizeObserver(measureBounds);
        canvasObserver.observe(canvas);
      }
    }
    measureBounds();
  }

  function measureBounds() {
    const bounds = canvas?.getBoundingClientRect();
    const base = container?.getBoundingClientRect();
    if (!bounds || !base) {
      setRect(null);
      return;
    }
    setRect({
      left: bounds.left - base.left,
      top: bounds.top - base.top,
      width: bounds.width,
      height: bounds.height,
    });
  }

  function panelRect() {
    const bounds = rect();
    if (!bounds || !props.view.listOpen) return null;
    return {
      x: (bounds.left ?? 0) + bounds.width - 340 - 8,
      y: (bounds.top ?? 0) + 8,
      width: 340,
      height: maxHeight(),
    };
  }

  function cardOrigin(point: { x: number; y: number }) {
    const bounds = rect();
    const page = viewport();
    if (!bounds || !page) return null;
    return browserCommentCardOrigin(bounds, page, point, cardSize(), panelRect());
  }

  function displayName(comment: PageComment): string {
    if (props.view.isOwn(comment)) return props.view.author?.name ?? comment.authorName ?? "";
    return comment.authorName ?? "";
  }

  function number(comment: PageComment): number {
    return pageCommentNumber(props.view.comments, comment.id) || 0;
  }

  function perform(action: BrowserCommentAction) {
    props.onAction(action);
  }

  function setVoiceError(key: string, message: string | null) {
    setVoiceErrors((current) => ({ ...current, [key]: message }));
  }

  function dictationFor(key: string, start: () => void): BrowserCommentDictation | undefined {
    if (!voice) return undefined;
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
    voice?.onStart({
      key,
      draft: () => props.view.composeText,
      setDraft: (text) => {
        if (props.view.composePinId === pinId) props.onComposeText(text);
      },
      showError: (message) => setVoiceError(key, message),
    });
  }

  function startReplyVoice(comment: PageComment) {
    const key = replyVoiceKey(comment.id);
    voice?.onStart({
      key,
      draft: () => replyDrafts()[comment.id] ?? "",
      setDraft: (text) => setReplyText(comment.id, text),
      showError: (message) => setVoiceError(key, message),
    });
  }

  function setReplyText(commentId: string, text: string) {
    setReplyDrafts((current) => ({ ...current, [commentId]: text.slice(0, BROWSER_COMMENT_LIMITS.text) }));
  }

  const openCards = createMemo(() =>
    [props.view.composeOpen, props.view.listOpen, props.view.threadCommentId ?? ""].join(":"),
  );
  const anyCardOpen = createMemo(
    () => props.view.composeOpen || props.view.listOpen || props.view.threadCommentId !== null,
  );
  const pageCard = createMemo(() => [props.view.composeOpen, props.view.threadCommentId ?? ""].join(":"));

  createEffect(openCards, () => {
    if (voice && voice.phase !== "idle") voice.onCancel();
  });

  onSettled(() => {
    measure();
    if (container) {
      surfaceObserver = new ResizeObserver(measure);
      surfaceObserver.observe(container);
    }
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    const mutation = new MutationObserver(measure);
    if (container?.parentElement) mutation.observe(container.parentElement, { childList: true, subtree: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || modalOpen) return;
      const target = event.target;
      if (target instanceof Element && target.closest(".ui-action-menu, [role=dialog], [role=alertdialog]")) return;
      if (voice && voice.phase !== "idle") {
        event.preventDefault();
        voice.onCancel();
        return;
      }
      if (event.defaultPrevented && props.view.threadCommentId === null) return;
      const pinId = props.view.composePinId;
      if (props.view.threadCommentId === null && props.view.composeOpen && pinId !== null) {
        event.preventDefault();
        perform(props.view.composeText.trim().length === 0 ? { type: "cancel", pinId } : { type: "close" });
        return;
      }
      if (props.view.threadCommentId !== null || props.view.listOpen) {
        event.preventDefault();
        perform({ type: "close" });
      }
    };
    const onOutsideKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Node && container?.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true]")) return;
      onKeyDown(event);
      if (event.defaultPrevented) event.stopImmediatePropagation();
    };
    const onInsideKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Node && container?.contains(event.target)) onKeyDown(event);
    };
    window.addEventListener("keydown", onOutsideKeyDown, true);
    document.addEventListener("keydown", onInsideKeyDown);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("keydown", onOutsideKeyDown, true);
      document.removeEventListener("keydown", onInsideKeyDown);
      mutation.disconnect();
      canvasObserver?.disconnect();
      surfaceObserver?.disconnect();
    };
  });
  onCleanup(() => {
    canvasObserver?.disconnect();
    surfaceObserver?.disconnect();
  });

  let hadCard = false;
  createEffect(anyCardOpen, (open) => {
    if (hadCard && !open) requestAnimationFrame(() => canvas?.focus({ preventScroll: true }));
    hadCard = open;
  });

  createEffect(pageCard, () => {
    let observer: ResizeObserver | undefined;
    const frame = requestAnimationFrame(() => {
      const element = container?.querySelector<HTMLElement>(".browser-comment-remote-card .browser-comment-card");
      if (!element) return;
      observer = new ResizeObserver(() => {
        const bounds = element.getBoundingClientRect();
        setCardSize((current) =>
          current.width === bounds.width && current.height === bounds.height
            ? current
            : { width: bounds.width, height: bounds.height },
        );
      });
      observer.observe(element);
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  });

  return (
    <div
      class="browser-comment-remote"
      style={{ "--browser-comment-accent": props.view.accent ?? "#2563eb" }}
      ref={(element) => (container = element)}
    >
      <Show when={!props.view.paused}>
        <Show when={rect() && viewport()}>
          <Show when={preview()}>
            {(comment) => (
              <div class="browser-comment-remote-card" style={cardStyle(livePoint(comment()))}>
                <BrowserCommentPreviewCard
                  comment={comment()}
                  number={number(comment())}
                  agentName={props.view.agentName}
                  agentAvatar={props.view.agentAvatar}
                  author={{ name: displayName(comment()), avatar: props.view.author?.avatar ?? null }}
                  accent={props.view.accent}
                  maxHeight={maxHeight()}
                />
              </div>
            )}
          </Show>
          <Show when={props.view.canWrite && props.view.composeOpen ? pin() : undefined}>
            {(entry) => (
              <div class="browser-comment-remote-card" style={cardStyle(entry())}>
                <BrowserCommentComposeCard
                  label={targetLabel(entry())}
                  text={props.view.composeText}
                  agentName={props.view.agentName}
                  agentAvatar={props.view.agentAvatar}
                  author={props.view.author}
                  accent={props.view.accent}
                  sendToAgent={props.view.sendToAgent}
                  maxHeight={maxHeight()}
                  onText={(text) => props.onComposeText(text)}
                  onSendToAgent={(value) => perform({ type: "sendToAgent", value })}
                  onSubmit={() => perform({ type: "submit", pinId: entry().id, text: props.view.composeText })}
                  onCancel={() => perform({ type: "cancel", pinId: entry().id })}
                  onClose={() => perform({ type: "close" })}
                  voice={dictationFor(composeVoiceKey(entry().id), () => startComposeVoice(entry().id))}
                  voiceError={voiceErrors()[composeVoiceKey(entry().id)] ?? null}
                />
              </div>
            )}
          </Show>
          <Show when={thread()}>
            {(comment) => {
              const row = () => props.view.pageRows.find((entry) => entry.id === comment().id);
              return (
                <Show
                  when={row()?.onPage !== false}
                  fallback={
                    <div class="browser-comment-remote-card browser-comment-remote-floating">{threadCard(comment)}</div>
                  }
                >
                  <div class="browser-comment-remote-card" style={cardStyle(livePoint(comment()))}>
                    {threadCard(comment)}
                  </div>
                </Show>
              );
            }}
          </Show>
        </Show>
        <Show when={props.view.listOpen}>
          <div class="browser-comment-remote-panel">
            <BrowserCommentListCard
              rows={props.view.rows}
              agentName={props.view.agentName}
              agentAvatar={props.view.agentAvatar}
              author={props.view.author}
              accent={props.view.accent}
              selectedId={props.view.threadCommentId}
              scope={props.view.panelScope}
              includeResolved={props.view.panelIncludeResolved}
              truncated={props.view.allTruncated}
              maxHeight={maxHeight()}
              canManage={(row) => {
                if (!props.view.canWrite) return false;
                const comment = commentOf(row.id);
                return comment !== undefined && (props.view.isOwn(comment) || props.view.canRemoveThread(comment));
              }}
              canResolve={props.view.canWrite}
              canSendDrafts={props.view.canWrite}
              onFilter={(scope, includeResolved) => perform({ type: "panelFilter", scope, includeResolved })}
              onSelect={(commentId) => perform({ type: "select", commentId })}
              onResolve={(row, resolved) => perform({ type: "resolve", commentId: row.id, resolved })}
              onEdit={(row) => perform({ type: "select", commentId: row.id })}
              onRemove={(row) => perform({ type: "select", commentId: row.id })}
              onSendDrafts={() => perform({ type: "sendDrafts" })}
              onClose={() => perform({ type: "close" })}
            />
          </div>
        </Show>
      </Show>
    </div>
  );

  function targetLabel(entry: { role?: string | undefined; name?: string | undefined }): string {
    if (entry.role !== undefined && entry.name !== undefined)
      return currentText().t("browser.annotate.pin.target", { role: entry.role, name: entry.name });
    if (entry.role !== undefined) return currentText().t("browser.annotate.pin.role", { role: entry.role });
    if (entry.name !== undefined) return currentText().t("browser.annotate.pin.name", { name: entry.name });
    return currentText().t("browser.annotate.pin.spot");
  }

  function livePoint(comment: PageComment): { x: number; y: number } {
    const point = props.view.points.find((entry) => entry.id === comment.id);
    return { x: point?.x ?? comment.x, y: point?.y ?? comment.y };
  }

  function cardStyle(point: { x: number; y: number }) {
    const origin = cardOrigin(point);
    return origin ? { left: `${origin.x}px`, top: `${origin.y}px` } : {};
  }

  function threadCard(comment: () => PageComment) {
    const own = () => props.view.isOwn(comment());
    return (
      <BrowserCommentThreadCard
        comment={comment()}
        number={number(comment())}
        agentName={props.view.agentName}
        agentAvatar={props.view.agentAvatar}
        author={{ name: displayName(comment()), avatar: own() ? (props.view.author?.avatar ?? null) : null }}
        accent={props.view.accent}
        maxHeight={maxHeight()}
        reply={replyDrafts()[comment().id] ?? ""}
        sendToAgent={props.view.sendToAgent}
        canEditComment={props.view.canWrite && own()}
        canRemoveThread={props.view.canWrite && props.view.canRemoveThread(comment())}
        canResolve={props.view.canWrite}
        canReply={props.view.canWrite}
        canEditReply={(reply) => props.view.canWrite && props.view.isOwnReply(reply)}
        canRemoveReply={(reply) => props.view.canWrite && props.view.isOwnReply(reply)}
        onReplyText={(text) => setReplyText(comment().id, text)}
        onReply={() => {
          const text = (replyDrafts()[comment().id] ?? "").trim();
          if (text.length === 0) return;
          perform({ type: "reply", commentId: comment().id, text });
          setReplyText(comment().id, "");
        }}
        onSendToAgent={(value) => perform({ type: "sendToAgent", value })}
        voice={dictationFor(replyVoiceKey(comment().id), () => startReplyVoice(comment()))}
        voiceError={voiceErrors()[replyVoiceKey(comment().id)] ?? null}
        onEditComment={(text) => perform({ type: "edit", commentId: comment().id, text })}
        onEditReply={(replyId, text) => perform({ type: "editReply", commentId: comment().id, replyId, text })}
        onRemoveComment={() => perform({ type: "remove", commentId: comment().id })}
        onRemoveReply={(replyId) => perform({ type: "removeReply", commentId: comment().id, replyId })}
        onResolve={(resolved) => perform({ type: "resolve", commentId: comment().id, resolved })}
        onClose={() => perform({ type: "close" })}
        onDeleteOpen={(open) => {
          modalOpen = open;
        }}
      />
    );
  }
}
