import type { PageComment, PageCommentReply } from "@openbot/contracts/ipc";
import { BROWSER_COMMENT_LIMITS } from "@openbot/contracts/ipc";
import { Button, Check, Pencil, Send, Textarea, Trash2, Undo2, X } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, For, onSettled, Show } from "solid-js";

export interface BrowserCommentComposeCardProps {
  label: string | null;
  text: string;
  maxHeight: number;
  disabled?: boolean;
  onText: (text: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export interface BrowserCommentThreadCardProps {
  comment: PageComment;
  number: number;
  agentName: string | null;
  maxHeight: number;
  reply: string;
  editing: boolean;
  editText: string;
  disabled?: boolean;
  onReplyText: (text: string) => void;
  onReply: () => void;
  onEditStart: () => void;
  onEditText: (text: string) => void;
  onEditSave: () => void;
  onEditCancel: () => void;
  onResolve: (resolved: boolean) => void;
  onRemove: () => void;
  onClose: () => void;
}

export interface BrowserCommentPreviewCardProps {
  comment: PageComment;
  number: number;
  maxHeight: number;
}

function relativeTime(iso: string, t: ReturnType<typeof useText>["t"], format: ReturnType<typeof useText>["format"]) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return t("browser.comment.time.justNow");
  if (minutes < 60) return t("browser.comment.time.minutes", { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("browser.comment.time.hours", { hours });
  return format.date(new Date(iso), { month: "short", day: "numeric" });
}

function replyAuthor(reply: PageCommentReply): "agent" | "user" {
  return reply.author;
}

export function BrowserCommentComposeCard(props: BrowserCommentComposeCardProps) {
  const { t } = useText();
  let input: HTMLTextAreaElement | undefined;
  onSettled(() => {
    requestAnimationFrame(() => input?.focus());
  });
  return (
    <div class="browser-comment-card browser-comment-compose" style={{ "max-height": `${props.maxHeight}px` }}>
      <div class="browser-comment-label">{props.label ?? t("browser.annotate.pin.spot")}</div>
      <Textarea
        ref={(element) => {
          input = element;
        }}
        class="browser-comment-input"
        rows={1}
        value={props.text}
        maxlength={BROWSER_COMMENT_LIMITS.text}
        placeholder={t("browser.annotate.note.placeholder")}
        aria-label={t("browser.comment.note")}
        disabled={props.disabled}
        onValueChange={(text) => props.onText(text)}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            if (props.text.trim().length === 0) props.onCancel();
            else props.onClose();
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            props.onSubmit();
          }
        }}
      />
      <div class="browser-comment-actions">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("browser.comment.cancel")}
          title={t("browser.comment.cancel")}
          disabled={props.disabled}
          onClick={() => props.onCancel()}
        >
          <X aria-hidden="true" />
        </Button>
        <Button
          size="icon-sm"
          aria-label={t("browser.comment.submit")}
          title={t("browser.comment.submit")}
          disabled={props.disabled || props.text.trim().length === 0}
          onClick={() => props.onSubmit()}
        >
          <Send aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function BrowserCommentThreadCard(props: BrowserCommentThreadCardProps) {
  const { t, format } = useText();
  const [confirming, setConfirming] = createSignal(false);
  const resolved = () => props.comment.state === "resolved";
  return (
    <div class="browser-comment-card browser-comment-thread" style={{ "max-height": `${props.maxHeight}px` }}>
      <div class="browser-comment-thread-head">
        <span class="browser-comment-number" aria-hidden="true">
          {props.number}
        </span>
        <span class="browser-comment-author">{t("browser.comment.you")}</span>
        <span class="browser-comment-time">{relativeTime(props.comment.createdAt, t, format)}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={resolved() ? t("browser.comment.reopen") : t("browser.comment.resolve")}
          title={resolved() ? t("browser.comment.reopen") : t("browser.comment.resolve")}
          aria-pressed={resolved() ? "true" : "false"}
          disabled={props.disabled}
          onClick={() => props.onResolve(!resolved())}
        >
          <Show when={resolved()} fallback={<Check aria-hidden="true" />}>
            <Undo2 aria-hidden="true" />
          </Show>
        </Button>
        <Show when={props.comment.state === "draft" && !props.editing}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("browser.comment.edit")}
            title={t("browser.comment.edit")}
            disabled={props.disabled}
            onClick={() => props.onEditStart()}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("browser.comment.removeComment")}
          title={t("browser.comment.removeComment")}
          disabled={props.disabled}
          onClick={() => setConfirming(true)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={() => props.onClose()}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <Show when={confirming()}>
        <div class="browser-comment-confirm" role="alert">
          <strong class="browser-comment-confirm-title">{t("browser.comment.removeConfirm")}</strong>
          <span class="browser-comment-confirm-text">{t("browser.comment.removeConfirmDescription")}</span>
          <div class="browser-comment-actions">
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => {
                setConfirming(false);
                props.onRemove();
              }}
            >
              {t("browser.comment.removeComment")}
            </Button>
          </div>
        </div>
      </Show>
      <div class="browser-comment-thread-scroll">
        <Show when={props.editing} fallback={<p class="browser-comment-text">{props.comment.text}</p>}>
          <Textarea
            class="browser-comment-input"
            rows={2}
            value={props.editText}
            maxlength={BROWSER_COMMENT_LIMITS.text}
            aria-label={t("browser.comment.note")}
            disabled={props.disabled}
            onValueChange={(text) => props.onEditText(text)}
            onKeyDown={(event) => {
              if (event.isComposing) return;
              if (event.key === "Escape") {
                event.preventDefault();
                props.onEditCancel();
              } else if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                props.onEditSave();
              }
            }}
          />
          <div class="browser-comment-actions">
            <Button variant="ghost" size="sm" disabled={props.disabled} onClick={() => props.onEditCancel()}>
              {t("common.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={props.disabled || props.editText.trim().length === 0}
              onClick={() => props.onEditSave()}
            >
              {t("common.save")}
            </Button>
          </div>
        </Show>
        <Show when={props.comment.replies.length > 0}>
          <ol class="browser-comment-replies">
            <For each={props.comment.replies}>
              {(reply) => (
                <li class="browser-comment-reply">
                  <div class="browser-comment-reply-head">
                    <span class="browser-comment-author">
                      {replyAuthor(reply) === "user"
                        ? t("browser.comment.you")
                        : (props.agentName ?? t("browser.comment.agent"))}
                    </span>
                    <span class="browser-comment-time">{relativeTime(reply.createdAt, t, format)}</span>
                  </div>
                  <p class="browser-comment-text">{reply.text}</p>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </div>
      <div class="browser-comment-reply-box">
        <Textarea
          class="browser-comment-input"
          rows={1}
          value={props.reply}
          maxlength={BROWSER_COMMENT_LIMITS.text}
          placeholder={t("browser.comment.reply.placeholder")}
          aria-label={t("browser.comment.reply.placeholder")}
          disabled={props.disabled}
          onValueChange={(text) => props.onReplyText(text)}
          onKeyDown={(event) => {
            if (event.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (props.reply.trim().length > 0) props.onReply();
            }
          }}
        />
        <Button
          size="icon-sm"
          aria-label={t("browser.comment.reply.send")}
          title={t("browser.comment.reply.send")}
          disabled={props.disabled || props.reply.trim().length === 0}
          onClick={() => props.onReply()}
        >
          <Send aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

export function BrowserCommentPreviewCard(props: BrowserCommentPreviewCardProps) {
  const { t, format } = useText();
  return (
    <div
      class="browser-comment-card browser-comment-preview"
      style={{ "max-height": `${props.maxHeight}px` }}
      aria-hidden="true"
    >
      <div class="browser-comment-thread-head">
        <span class="browser-comment-number" aria-hidden="true">
          {props.number}
        </span>
        <span class="browser-comment-author">{t("browser.comment.you")}</span>
        <span class="browser-comment-time">{relativeTime(props.comment.createdAt, t, format)}</span>
      </div>
      <p class="browser-comment-preview-text">{props.comment.text}</p>
      <span class="browser-comment-preview-replies">
        {t("browser.comment.replyCount", { count: props.comment.replies.length })}
      </span>
    </div>
  );
}
