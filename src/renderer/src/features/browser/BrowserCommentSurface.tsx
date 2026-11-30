import {
  BROWSER_COMMENT_LIMITS,
  type BrowserCommentAction,
  type BrowserCommentComposePresentation,
  type BrowserCommentListPresentation,
  type BrowserCommentPresentation,
  type BrowserCommentPreviewPresentation,
  type BrowserCommentThreadPresentation,
  browserCommentPresentationId,
  type PageComment,
} from "@openbot/contracts/ipc";
import {
  BrowserCommentComposeCard,
  BrowserCommentListCard,
  BrowserCommentPreviewCard,
  BrowserCommentThreadCard,
} from "@openbot/ui/features/browser/BrowserCommentCard";
import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { browserCommentPort } from "./browser-comment-port";

function composeOf(presentation: BrowserCommentPresentation | null): BrowserCommentComposePresentation | null {
  return presentation?.kind === "compose" ? presentation : null;
}

function threadOf(presentation: BrowserCommentPresentation | null): BrowserCommentThreadPresentation | null {
  return presentation?.kind === "thread" ? presentation : null;
}

function previewOf(presentation: BrowserCommentPresentation | null): BrowserCommentPreviewPresentation | null {
  return presentation?.kind === "preview" ? presentation : null;
}

function listOf(presentation: BrowserCommentPresentation | null): BrowserCommentListPresentation | null {
  return presentation?.kind === "list" ? presentation : null;
}

export function BrowserCommentSurface() {
  const [presentation, setPresentation] = createSignal<BrowserCommentPresentation | null>(null);
  const [composeText, setComposeText] = createSignal("");
  const [replyDrafts, setReplyDrafts] = createSignal<Readonly<Record<string, string>>>({});
  const [editing, setEditing] = createSignal(false);
  const [editText, setEditText] = createSignal("");
  let received = false;
  let host: HTMLDivElement | undefined;
  let frame = 0;
  let lastHeight = -1;
  let lastKey: string | null = null;

  function apply(next: BrowserCommentPresentation | null) {
    received = true;
    if (next === null) {
      lastKey = null;
      setEditing(false);
      setPresentation(null);
      schedule();
      return;
    }
    const key = `${next.kind}:${browserCommentPresentationId(next)}`;
    if (next.kind === "compose" && (lastKey === null || lastKey !== key)) {
      setComposeText(next.text);
    }
    if (next.kind === "thread" && lastKey !== key) {
      setEditing(false);
      setEditText(next.comment.text);
    }
    lastKey = key;
    setPresentation(next);
    schedule();
  }

  function perform(action: BrowserCommentAction) {
    void browserCommentPort()
      .browserComment.performAction(action)
      .catch(() => undefined);
  }

  function close() {
    lastKey = null;
    setEditing(false);
    setPresentation(null);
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
    const text = (replyDrafts()[comment.id] ?? "").trim();
    if (text.length === 0) return;
    perform({ type: "reply", commentId: comment.id, text });
    setReplyDrafts((drafts) => ({ ...drafts, [comment.id]: "" }));
  }

  function saveEdit(comment: PageComment) {
    const text = editText().trim();
    if (text.length === 0) return;
    perform({ type: "edit", commentId: comment.id, text });
    setEditing(false);
  }

  function measure() {
    frame = 0;
    const current = presentation();
    if (current === null) return;
    const card = host?.firstElementChild;
    const natural = card instanceof HTMLElement ? card.scrollHeight : 0;
    const next = Math.max(0, Math.ceil(Math.min(natural, current.maxHeight ?? BROWSER_COMMENT_LIMITS.height)));
    if (next === lastHeight) return;
    lastHeight = next;
    void browserCommentPort()
      .browserComment.setHeight(next)
      .catch(() => undefined);
  }

  function schedule() {
    if (frame === 0) frame = requestAnimationFrame(measure);
  }

  onSettled(() => {
    const port = browserCommentPort();
    const stop = port.browserComment.onPresentation(apply);
    void port.browserComment
      .getPresentation()
      .then((current) => {
        if (!received) apply(current);
      })
      .catch(() => undefined);
    const resize = new ResizeObserver(schedule);
    if (host) resize.observe(host);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || presentation()?.kind !== "list") return;
      event.preventDefault();
      perform({ type: "close" });
      close();
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("keydown", onKeyDown);
    schedule();
    return () => {
      stop();
      resize.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("keydown", onKeyDown);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  });

  return (
    <div class="browser-comment-surface">
      <div class="browser-comment-card-host" ref={(element) => (host = element)}>
        <Show when={presentation()}>
          {(current) => (
            <Switch>
              <Match when={composeOf(current())}>
                {(compose) => (
                  <BrowserCommentComposeCard
                    label={compose().label}
                    text={composeText()}
                    agentName={compose().agentName ?? ""}
                    sendToAgent={compose().sendToAgent ?? true}
                    maxHeight={compose().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                    onText={changeComposeText}
                    onSendToAgent={(value) => perform({ type: "sendToAgent", value })}
                    onSubmit={submitCompose}
                    onCancel={cancelCompose}
                    onClose={dismissCompose}
                  />
                )}
              </Match>
              <Match when={threadOf(current())}>
                {(thread) => (
                  <BrowserCommentThreadCard
                    comment={thread().comment}
                    number={thread().number}
                    agentName={thread().agentName ?? null}
                    maxHeight={thread().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                    reply={replyDrafts()[thread().comment.id] ?? ""}
                    editing={editing()}
                    editText={editText()}
                    sendToAgent={thread().sendToAgent ?? true}
                    onReplyText={(text) => replyText(thread().comment, text)}
                    onReply={() => sendReply(thread().comment)}
                    onSendToAgent={(value) => perform({ type: "sendToAgent", value })}
                    onSend={() => perform({ type: "sendComment", commentId: thread().comment.id })}
                    onEditStart={() => {
                      setEditText(thread().comment.text);
                      setEditing(true);
                    }}
                    onEditText={setEditText}
                    onEditSave={() => saveEdit(thread().comment)}
                    onEditCancel={() => setEditing(false)}
                    onResolve={(resolved) => perform({ type: "resolve", commentId: thread().comment.id, resolved })}
                    onRemove={() => {
                      perform({ type: "remove", commentId: thread().comment.id });
                      close();
                    }}
                    onClose={() => {
                      perform({ type: "close" });
                      close();
                    }}
                  />
                )}
              </Match>
              <Match when={listOf(current())}>
                {(list) => (
                  <BrowserCommentListCard
                    rows={list().rows}
                    agentName={list().agentName ?? ""}
                    draftCount={list().rows.filter((row) => row.state === "draft").length}
                    maxHeight={list().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                    onSelect={(commentId) => {
                      perform({ type: "select", commentId });
                      close();
                    }}
                    onSendDrafts={() => perform({ type: "sendDrafts" })}
                  />
                )}
              </Match>
              <Match when={previewOf(current())}>
                {(preview) => (
                  <BrowserCommentPreviewCard
                    comment={preview().comment}
                    number={preview().number}
                    maxHeight={preview().maxHeight ?? BROWSER_COMMENT_LIMITS.height}
                  />
                )}
              </Match>
            </Switch>
          )}
        </Show>
      </div>
    </div>
  );
}
