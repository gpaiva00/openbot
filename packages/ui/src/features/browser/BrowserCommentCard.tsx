import type { BrowserCommentListRow, PageComment, PageCommentReply } from "@openbot/contracts/ipc";
import { BROWSER_COMMENT_LIMITS } from "@openbot/contracts/ipc";
import { Button, Check, Checkbox, LoaderCircle, Mic, Pencil, Send, Textarea, Trash2, Undo2, X } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, For, onSettled, Show } from "solid-js";
import { type VoicePhase, voiceButtonLabel } from "../conversation/VoiceRecordingMorph";

export interface BrowserCommentDictation {
  phase: VoicePhase;
  elapsedSeconds: number;
  modelProgress: number | null;
  blocked: boolean;
  onStart: () => void;
  onCancel: () => void;
  onFinish: () => void;
}

export interface BrowserCommentComposeCardProps {
  label: string | null;
  text: string;
  maxHeight: number;
  agentName: string;
  sendToAgent: boolean;
  disabled?: boolean;
  voice?: BrowserCommentDictation | undefined;
  voiceError?: string | null | undefined;
  onText: (text: string) => void;
  onSendToAgent: (value: boolean) => void;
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
  sendToAgent: boolean;
  disabled?: boolean;
  voice?: BrowserCommentDictation | undefined;
  voiceError?: string | null | undefined;
  onReplyText: (text: string) => void;
  onReply: () => void;
  onSendToAgent: (value: boolean) => void;
  onSend: () => void;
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

export interface BrowserCommentListCardProps {
  rows: readonly BrowserCommentListRow[];
  agentName: string;
  draftCount: number;
  maxHeight: number;
  disabled?: boolean;
  onSelect: (commentId: string) => void;
  onSendDrafts: () => void;
}

const COMMENT_STATE_KEY = {
  draft: "browser.comment.state.draft",
  sent: "browser.comment.state.sent",
  resolved: "browser.comment.state.resolved",
  answered: "browser.comment.state.answered",
} as const;

function commentStateKey(row: BrowserCommentListRow): (typeof COMMENT_STATE_KEY)[keyof typeof COMMENT_STATE_KEY] {
  if (row.state === "sent" && row.answered) return COMMENT_STATE_KEY.answered;
  return COMMENT_STATE_KEY[row.state];
}

function SendToAgent(props: {
  checked: boolean;
  disabled?: boolean | undefined;
  agentName: string;
  onChange: (value: boolean) => void;
}) {
  const { t } = useText();
  return (
    <span class="browser-comment-send-choice">
      <Checkbox
        checked={props.checked}
        disabled={props.disabled}
        aria-label={t("browser.comment.send.toAgent", { name: props.agentName })}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{t("browser.comment.send.toAgent", { name: props.agentName })}</span>
    </span>
  );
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

function formatDictationDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function DictationButton(props: { dictation?: BrowserCommentDictation | undefined; disabled?: boolean | undefined }) {
  const { t } = useText();
  const recording = () => props.dictation?.phase === "recording";
  const pending = () => {
    const phase = props.dictation?.phase;
    return phase === "preparing" || phase === "requesting" || phase === "transcribing";
  };
  return (
    <Show when={props.dictation}>
      {(dictation) => (
        <>
          <Show when={dictation().phase === "preparing" && dictation().modelProgress !== null}>
            <span class="browser-comment-voice-progress" role="status">
              {t("composer.voice.progress", { progress: dictation().modelProgress ?? 0 })}
            </span>
          </Show>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            class="browser-comment-dictation"
            data-recording={recording() ? "" : undefined}
            aria-label={t(voiceButtonLabel(dictation().phase, dictation().modelProgress))}
            title={t(voiceButtonLabel(dictation().phase, dictation().modelProgress))}
            aria-pressed={recording() ? "true" : "false"}
            disabled={props.disabled || pending() || dictation().blocked}
            onClick={() => {
              if (recording()) dictation().onFinish();
              else if (dictation().phase === "idle") dictation().onStart();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !recording()) return;
              event.preventDefault();
              dictation().onCancel();
            }}
          >
            <Show
              when={recording()}
              fallback={
                <Show when={pending()} fallback={<Mic aria-hidden="true" />}>
                  <LoaderCircle class="composer-spinner" aria-hidden="true" />
                </Show>
              }
            >
              <span class="browser-comment-dictation-level" aria-hidden="true" />
              <time class="browser-comment-dictation-time" datetime={`PT${dictation().elapsedSeconds}S`}>
                {formatDictationDuration(dictation().elapsedSeconds)}
              </time>
            </Show>
          </Button>
        </>
      )}
    </Show>
  );
}

export function BrowserCommentComposeCard(props: BrowserCommentComposeCardProps) {
  const { t } = useText();
  const voiceBusy = () => props.voice !== undefined && props.voice.phase !== "idle";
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
          const voice = props.voice;
          if (voice && voice.phase !== "idle") {
            if (event.key === "Escape") {
              event.preventDefault();
              voice.onCancel();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (voice.phase === "recording") voice.onFinish();
              return;
            }
          }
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
      <div class="browser-comment-footer">
        <SendToAgent
          checked={props.sendToAgent}
          disabled={props.disabled}
          agentName={props.agentName}
          onChange={(value) => props.onSendToAgent(value)}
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
          <DictationButton dictation={props.voice} disabled={props.disabled} />
          <Button
            size="icon-sm"
            aria-label={t("browser.comment.submit")}
            title={t("browser.comment.submit")}
            disabled={props.disabled || props.text.trim().length === 0 || voiceBusy()}
            onClick={() => props.onSubmit()}
          >
            <Send aria-hidden="true" />
          </Button>
        </div>
      </div>
      <Show when={props.voiceError}>
        {(message) => (
          <p class="browser-comment-voice-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
    </div>
  );
}

export function BrowserCommentThreadCard(props: BrowserCommentThreadCardProps) {
  const { t, format } = useText();
  const [confirming, setConfirming] = createSignal(false);
  const resolved = () => props.comment.state === "resolved";
  const voiceBusy = () => props.voice !== undefined && props.voice.phase !== "idle";
  return (
    <div class="browser-comment-card browser-comment-thread" style={{ "max-height": `${props.maxHeight}px` }}>
      <div class="browser-comment-thread-head">
        <Show when={props.number > 0}>
          <span class="browser-comment-number" aria-hidden="true">
            {props.number}
          </span>
        </Show>
        <span class="browser-comment-author">{t("browser.comment.you")}</span>
        <span class="browser-comment-time">{relativeTime(props.comment.createdAt, t, format)}</span>
        <span class="browser-comment-state" data-state={props.comment.state}>
          {t(
            COMMENT_STATE_KEY[
              props.comment.state === "sent" && props.comment.replies.some((reply) => reply.author === "agent")
                ? "answered"
                : props.comment.state
            ],
          )}
        </span>
        <Show when={props.comment.state === "draft"}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("browser.comment.send.now")}
            title={t("browser.comment.send.now")}
            disabled={props.disabled}
            onClick={() => props.onSend()}
          >
            <Send aria-hidden="true" />
          </Button>
        </Show>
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
        <SendToAgent
          checked={props.sendToAgent}
          disabled={props.disabled}
          agentName={props.agentName ?? ""}
          onChange={(value) => props.onSendToAgent(value)}
        />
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
            const voice = props.voice;
            if (voice && voice.phase !== "idle") {
              if (event.key === "Escape") {
                event.preventDefault();
                voice.onCancel();
                return;
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (voice.phase === "recording") voice.onFinish();
                return;
              }
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (props.reply.trim().length > 0) props.onReply();
            }
          }}
        />
        <DictationButton dictation={props.voice} disabled={props.disabled} />
        <Button
          size="icon-sm"
          aria-label={t("browser.comment.reply.send")}
          title={t("browser.comment.reply.send")}
          disabled={props.disabled || props.reply.trim().length === 0 || voiceBusy()}
          onClick={() => props.onReply()}
        >
          <Send aria-hidden="true" />
        </Button>
      </div>
      <Show when={props.voiceError}>
        {(message) => (
          <p class="browser-comment-voice-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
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
        <Show when={props.number > 0}>
          <span class="browser-comment-number" aria-hidden="true">
            {props.number}
          </span>
        </Show>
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

export function BrowserCommentListCard(props: BrowserCommentListCardProps) {
  const { t } = useText();
  const unresolved = () => props.rows.filter((row) => row.state !== "resolved");
  const resolved = () => props.rows.filter((row) => row.state === "resolved");
  return (
    <div class="browser-comment-card browser-comment-list" style={{ "max-height": `${props.maxHeight}px` }}>
      <div class="browser-comment-list-head">
        <span class="browser-comment-list-title">{t("browser.comment.showAll", { count: unresolved().length })}</span>
      </div>
      <Show
        when={props.rows.length > 0}
        fallback={<p class="browser-comment-list-empty">{t("browser.comment.empty")}</p>}
      >
        <div class="browser-comment-list-scroll">
          <ol class="browser-comment-list-items">
            <For each={unresolved()}>
              {(row) => <CommentRowButton row={row} disabled={props.disabled} onSelect={props.onSelect} />}
            </For>
          </ol>
          <Show when={resolved().length > 0}>
            <details class="browser-comment-resolved">
              <summary>{t("browser.comment.resolvedGroup", { count: resolved().length })}</summary>
              <ol class="browser-comment-list-items">
                <For each={resolved()}>
                  {(row) => <CommentRowButton row={row} disabled={props.disabled} onSelect={props.onSelect} />}
                </For>
              </ol>
            </details>
          </Show>
        </div>
      </Show>
      <Show when={props.draftCount > 0}>
        <Button
          class="browser-comment-send-drafts"
          size="sm"
          disabled={props.disabled}
          onClick={() => props.onSendDrafts()}
        >
          {t("browser.comment.send.drafts", { count: props.draftCount })}
        </Button>
      </Show>
    </div>
  );
}

function CommentRowButton(props: {
  row: BrowserCommentListRow;
  disabled?: boolean | undefined;
  onSelect: (commentId: string) => void;
}) {
  const { t } = useText();
  return (
    <li>
      <Button
        variant="ghost"
        class="browser-comment-row"
        data-state={props.row.state}
        disabled={props.disabled}
        onClick={() => props.onSelect(props.row.id)}
      >
        <Show when={props.row.number > 0}>
          <span class="browser-comment-row-number" aria-hidden="true">
            {props.row.number}
          </span>
        </Show>
        <span class="browser-comment-row-main">
          <span class="browser-comment-row-text">{props.row.text}</span>
          <span class="browser-comment-row-meta">
            {t(commentStateKey(props.row))}
            <Show when={props.row.replies > 0}> · {t("browser.comment.replyCount", { count: props.row.replies })}</Show>
            <Show when={!props.row.onPage}> · {t("browser.comment.notOnPage")}</Show>
          </span>
        </span>
        <Show when={props.row.hasNewReply}>
          <span class="browser-comment-new-reply" aria-hidden="true" />
        </Show>
      </Button>
    </li>
  );
}
