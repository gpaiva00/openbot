import { readableInk } from "@openbot/brand/color-contrast";
import type {
  BrowserCommentAuthor,
  BrowserCommentAvatar,
  BrowserCommentListRow,
  PageComment,
  PageCommentReply,
} from "@openbot/contracts/ipc";
import { BROWSER_COMMENT_LIMITS, isAvatarColor, isAvatarHue } from "@openbot/contracts/ipc";
import {
  ArrowUp,
  Button,
  buttonVariants,
  Check,
  Checkbox,
  ConfirmDialog,
  DropdownMenu,
  Ellipsis,
  Filter,
  LoaderCircle,
  Mic,
  Pencil,
  Textarea,
  Trash2,
  Undo2,
  X,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { AgentAvatar } from "../agents/AgentAvatar";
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

interface BrowserCommentPerson {
  author: BrowserCommentAuthor | null;
  agentName: string | null;
  agentAvatar: BrowserCommentAvatar | null;
}

export interface BrowserCommentComposeCardProps extends BrowserCommentPerson {
  agentName: string;
  label: string | null;
  text: string;
  maxHeight: number;
  accent: string | null;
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

export interface BrowserCommentThreadCardProps extends BrowserCommentPerson {
  comment: PageComment;
  number: number;
  maxHeight: number;
  accent: string | null;
  reply: string;
  sendToAgent: boolean;
  disabled?: boolean;
  voice?: BrowserCommentDictation | undefined;
  voiceError?: string | null | undefined;
  onReplyText: (text: string) => void;
  onReply: () => void;
  onSendToAgent: (value: boolean) => void;
  onEditComment: (text: string) => void;
  onEditReply: (replyId: string, text: string) => void;
  onRemoveComment: () => void;
  onRemoveReply: (replyId: string) => void;
  onResolve: (resolved: boolean) => void;
  onClose: () => void;
  onDeleteOpen?: (open: boolean) => void;
  canEditComment?: boolean | undefined;
  canRemoveThread?: boolean | undefined;
  canResolve?: boolean | undefined;
  canReply?: boolean | undefined;
  canEditReply?: ((reply: PageCommentReply) => boolean) | undefined;
  canRemoveReply?: ((reply: PageCommentReply) => boolean) | undefined;
}

export interface BrowserCommentPreviewCardProps extends BrowserCommentPerson {
  comment: PageComment;
  number: number;
  maxHeight: number;
  accent: string | null;
}

export interface BrowserCommentListCardProps extends BrowserCommentPerson {
  rows: readonly BrowserCommentListRow[];
  maxHeight: number;
  accent: string | null;
  selectedId: string | null;
  scope: "page" | "all";
  includeResolved: boolean;
  truncated: boolean;
  disabled?: boolean;
  onFilter: (scope: "page" | "all", includeResolved: boolean) => void;
  onSelect: (commentId: string) => void;
  onResolve: (comment: BrowserCommentListRow, resolved: boolean) => void;
  onEdit: (comment: BrowserCommentListRow) => void;
  onRemove: (comment: BrowserCommentListRow) => void;
  onSendDrafts: () => void;
  onClose: () => void;
  canManage?: ((row: BrowserCommentListRow) => boolean) | undefined;
  canResolve?: boolean | undefined;
  canSendDrafts?: boolean | undefined;
}

export function commentAccentStyle(accent: string | null): Record<string, string> {
  const color = accent ?? "#2563eb";
  return {
    "--browser-comment-accent": color,
    "--browser-comment-accent-ink": readableInk(color),
  };
}

function relativeTime(iso: string, t: ReturnType<typeof useText>["t"], format: ReturnType<typeof useText>["format"]) {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return t("browser.comment.time.justNow");
  if (minutes < 60) return t("browser.comment.time.minutes", { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("browser.comment.time.hours", { hours });
  return format.date(new Date(iso), { month: "short", day: "numeric" });
}

function formatDictationDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function CommentAvatar(props: { avatar: BrowserCommentAvatar | null; name: string; agent?: boolean }) {
  const color = () => {
    const value = props.avatar?.color?.toLowerCase();
    return isAvatarColor(value) ? value : null;
  };
  return (
    <span class="browser-comment-avatar" data-agent={props.agent === true ? "" : undefined} aria-hidden="true">
      <Show
        when={props.avatar?.url || props.avatar?.seed}
        fallback={
          <span data-neutral="" aria-hidden="true">
            {initials(props.name)}
          </span>
        }
      >
        <AgentAvatar
          url={props.avatar?.url ?? null}
          seed={props.avatar?.seed}
          hue={isAvatarHue(props.avatar?.hue) ? props.avatar?.hue : null}
          color={color()}
          motion="idle"
        />
      </Show>
    </span>
  );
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
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{t("browser.comment.send.toAgent", { name: props.agentName })}</span>
    </span>
  );
}

function AgentChip(props: { agentName: string; inline?: boolean }) {
  return (
    <span
      class={props.inline ? "browser-comment-chip browser-comment-chip-inline" : "browser-comment-chip"}
      aria-hidden="true"
    >
      @{props.agentName}
    </span>
  );
}

export function BrowserCommentComposeCard(props: BrowserCommentComposeCardProps) {
  const { t } = useText();
  const voiceBusy = () => props.voice !== undefined && props.voice.phase !== "idle";
  const [chipIndent, setChipIndent] = createSignal(0);
  let input: HTMLTextAreaElement | undefined;
  let chip: HTMLSpanElement | undefined;
  const chipShown = () => props.sendToAgent && props.agentName.length > 0;
  createEffect(
    () => ({ shown: chipShown(), name: props.agentName }),
    ({ shown }) => {
      requestAnimationFrame(() => setChipIndent(shown && chip ? chip.offsetWidth + 4 : 0));
    },
  );
  onSettled(() => {
    requestAnimationFrame(() => input?.focus());
  });
  return (
    <div
      class="browser-comment-card browser-comment-compose"
      style={{ ...commentAccentStyle(props.accent), "max-height": `${props.maxHeight}px` }}
    >
      <div class="browser-comment-label">{props.label ?? t("browser.annotate.pin.spot")}</div>
      <div class="browser-comment-text-shell" data-chip={chipShown() ? "" : undefined}>
        <Show when={chipShown()}>
          <span class="browser-comment-chip" ref={(element) => (chip = element)} aria-hidden="true">
            @{props.agentName}
          </span>
        </Show>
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
          style={{ "text-indent": `${chipIndent()}px` }}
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
            if (
              event.key === "Backspace" &&
              props.sendToAgent &&
              props.agentName.length > 0 &&
              input?.selectionStart === 0 &&
              input.selectionEnd === 0
            ) {
              event.preventDefault();
              props.onSendToAgent(false);
              return;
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
      </div>
      <div class="browser-comment-footer">
        <SendToAgent
          checked={props.sendToAgent}
          disabled={props.disabled}
          agentName={props.agentName}
          onChange={(value) => props.onSendToAgent(value)}
        />
        <div class="browser-comment-actions">
          <DictationButton dictation={props.voice} disabled={props.disabled} />
          <Button
            variant="ghost"
            size="icon-sm"
            class="browser-comment-send"
            aria-label={t("browser.comment.submit")}
            title={t("browser.comment.submit")}
            disabled={props.disabled || props.text.trim().length === 0 || voiceBusy()}
            onClick={() => props.onSubmit()}
          >
            <ArrowUp aria-hidden="true" />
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

function ReplyRow(props: {
  reply: string;
  sendToAgent: boolean;
  agentName: string;
  disabled?: boolean | undefined;
  voice?: BrowserCommentDictation | undefined;
  voiceBusy: () => boolean;
  onText: (text: string) => void;
  onSendToAgent: (value: boolean) => void;
  onReply: () => void;
}) {
  const { t } = useText();
  const [focused, setFocused] = createSignal(false);
  let input: HTMLTextAreaElement | undefined;
  const grown = () => focused() || props.reply.trim().length > 0;
  onSettled(() => {
    requestAnimationFrame(() => input?.focus());
  });
  return (
    <div class="browser-comment-reply-box" data-grown={grown() ? "" : undefined}>
      <Textarea
        ref={(element) => {
          input = element;
        }}
        class="browser-comment-input browser-comment-reply-input"
        rows={1}
        value={props.reply}
        maxlength={BROWSER_COMMENT_LIMITS.text}
        placeholder={t("browser.comment.reply.placeholder")}
        aria-label={t("browser.comment.reply.placeholder")}
        disabled={props.disabled}
        onFocus={() => setFocused(true)}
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
            input?.blur();
            if (props.reply.trim().length === 0) setFocused(false);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (props.reply.trim().length > 0) props.onReply();
          }
        }}
      />
      <Show when={grown()}>
        <div class="browser-comment-footer">
          <SendToAgent
            checked={props.sendToAgent}
            disabled={props.disabled}
            agentName={props.agentName}
            onChange={props.onSendToAgent}
          />
          <div class="browser-comment-actions">
            <DictationButton dictation={props.voice} disabled={props.disabled} />
            <Button
              variant="ghost"
              size="icon-sm"
              class="browser-comment-send"
              aria-label={t("browser.comment.reply.send")}
              title={t("browser.comment.reply.send")}
              disabled={props.disabled || props.reply.trim().length === 0 || props.voiceBusy()}
              onClick={props.onReply}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Show>
    </div>
  );
}

function ThreadEntryHead(props: {
  name: string;
  createdAt: string;
  editedAt: string | null;
  agent: boolean;
  avatar: BrowserCommentAvatar | null;
  children?: JSX.Element;
}) {
  const { t, format } = useText();
  return (
    <div class="browser-comment-entry-head">
      <CommentAvatar avatar={props.avatar} name={props.name} agent={props.agent} />
      <span class="browser-comment-author">{props.name}</span>
      <span class="browser-comment-time">{relativeTime(props.createdAt, t, format)}</span>
      <Show when={props.editedAt !== null}>
        <span class="browser-comment-edited">{t("browser.comment.edited")}</span>
      </Show>
      <div class="browser-comment-entry-actions">{props.children}</div>
    </div>
  );
}

function PersonMenu(props: {
  accent: string | null;
  thread: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useText();
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "icon-xs" })}
        aria-label={t("browser.comment.moreActions")}
        title={t("browser.comment.moreActions")}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content style={commentAccentStyle(props.accent)}>
          <Show when={props.canEdit}>
            <DropdownMenu.Item onSelect={props.onEdit}>
              <Pencil aria-hidden="true" />
              {t("browser.comment.edit")}
            </DropdownMenu.Item>
          </Show>
          <Show when={props.canDelete}>
            <DropdownMenu.Item class="ui-action-menu-danger" onSelect={props.onDelete}>
              <Trash2 aria-hidden="true" />
              {props.thread ? t("browser.comment.deleteThreadMenu") : t("browser.comment.delete")}
            </DropdownMenu.Item>
          </Show>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function EditField(props: {
  text: string;
  label: string;
  disabled?: boolean | undefined;
  onText: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useText();
  return (
    <div class="browser-comment-edit">
      <Textarea
        class="browser-comment-input"
        rows={2}
        value={props.text}
        maxlength={BROWSER_COMMENT_LIMITS.text}
        aria-label={props.label}
        disabled={props.disabled}
        onValueChange={props.onText}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            props.onSave();
          }
        }}
      />
      <div class="browser-comment-actions">
        <Button variant="ghost" size="sm" disabled={props.disabled} onClick={props.onCancel}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" disabled={props.disabled || props.text.trim().length === 0} onClick={props.onSave}>
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}

export function BrowserCommentThreadCard(props: BrowserCommentThreadCardProps) {
  const { t } = useText();
  const [editingComment, setEditingComment] = createSignal(false);
  const [editText, setEditText] = createSignal("");
  const [editingReplyId, setEditingReplyId] = createSignal<string | null>(null);
  const [editReplyText, setEditReplyText] = createSignal("");
  const [deleting, setDeleting] = createSignal<PageCommentReply | "thread" | null>(null);
  const resolved = () => props.comment.state === "resolved";
  const voiceBusy = () => props.voice !== undefined && props.voice.phase !== "idle";
  const personName = () => props.author?.name ?? props.comment.authorName ?? t("browser.comment.you");
  const personAvatar = () => props.author?.avatar ?? null;
  const agentName = () => props.agentName ?? t("browser.comment.agent");
  const canEditComment = () => props.canEditComment !== false;
  const canRemoveThread = () => props.canRemoveThread !== false;
  const canResolve = () => props.canResolve !== false;
  const canReply = () => props.canReply !== false;
  const canEditReply = (reply: PageCommentReply) => props.canEditReply?.(reply) ?? reply.author === "user";
  const canRemoveReply = (reply: PageCommentReply) => props.canRemoveReply?.(reply) ?? reply.author === "user";
  createEffect(
    () => props.comment.id,
    () => {
      setEditingComment(false);
      setEditingReplyId(null);
      setDeleting(null);
    },
  );
  const deleteOpen = () => deleting() !== null;
  createEffect(deleteOpen, (open) => props.onDeleteOpen?.(open));
  const deleteTitle = () =>
    deleting() === "thread" ? t("browser.comment.deleteThread") : t("browser.comment.deleteReply");
  const deleteDescription = () =>
    deleting() === "thread"
      ? t("browser.comment.deleteThreadDescription")
      : t("browser.comment.deleteReplyDescription");
  return (
    <div
      class="browser-comment-card browser-comment-thread"
      data-modal={deleteOpen() ? "" : undefined}
      style={{ ...commentAccentStyle(props.accent), "max-height": `${props.maxHeight}px` }}
    >
      <ThreadEntryHead
        name={personName()}
        createdAt={props.comment.createdAt}
        editedAt={props.comment.editedAt}
        agent={false}
        avatar={personAvatar()}
      >
        <Show when={canResolve()}>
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
        </Show>
        <Show when={canEditComment() || canRemoveThread()}>
          <PersonMenu
            accent={props.accent}
            thread
            canEdit={canEditComment()}
            canDelete={canRemoveThread()}
            onEdit={() => {
              setEditText(props.comment.text);
              setEditingComment(true);
            }}
            onDelete={() => setDeleting("thread")}
          />
        </Show>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={() => props.onClose()}
        >
          <X aria-hidden="true" />
        </Button>
      </ThreadEntryHead>
      <div class="browser-comment-thread-scroll">
        <Show
          when={editingComment()}
          fallback={
            <p class="browser-comment-text">
              <Show when={props.comment.state !== "draft" && props.agentName}>
                <AgentChip agentName={agentName()} inline />
              </Show>
              {props.comment.text}
            </p>
          }
        >
          <EditField
            text={editText()}
            label={t("browser.comment.note")}
            disabled={props.disabled}
            onText={setEditText}
            onSave={() => {
              props.onEditComment(editText().trim());
              setEditingComment(false);
            }}
            onCancel={() => setEditingComment(false)}
          />
        </Show>
        <Show when={props.comment.replies.length > 0}>
          <ol class="browser-comment-replies">
            <For each={props.comment.replies}>
              {(reply) => {
                const own = () => reply.author === "user";
                return (
                  <li class="browser-comment-reply">
                    <ThreadEntryHead
                      name={
                        own()
                          ? reply.own === true
                            ? personName()
                            : reply.authorName?.trim() || personName()
                          : agentName()
                      }
                      createdAt={reply.createdAt}
                      editedAt={reply.editedAt}
                      agent={!own()}
                      avatar={
                        own()
                          ? reply.own !== true && reply.authorName?.trim() && reply.authorName.trim() !== personName()
                            ? null
                            : personAvatar()
                          : props.agentAvatar
                      }
                    >
                      <Show when={canEditReply(reply) || canRemoveReply(reply)}>
                        <PersonMenu
                          accent={props.accent}
                          thread={false}
                          canEdit={canEditReply(reply)}
                          canDelete={canRemoveReply(reply)}
                          onEdit={() => {
                            setEditReplyText(reply.text);
                            setEditingReplyId(reply.id);
                          }}
                          onDelete={() => setDeleting(reply)}
                        />
                      </Show>
                    </ThreadEntryHead>
                    <Show
                      when={editingReplyId() === reply.id}
                      fallback={<p class="browser-comment-text">{reply.text}</p>}
                    >
                      <EditField
                        text={editReplyText()}
                        label={t("browser.comment.reply.placeholder")}
                        disabled={props.disabled}
                        onText={setEditReplyText}
                        onSave={() => {
                          props.onEditReply(reply.id, editReplyText().trim());
                          setEditingReplyId(null);
                        }}
                        onCancel={() => setEditingReplyId(null)}
                      />
                    </Show>
                  </li>
                );
              }}
            </For>
          </ol>
        </Show>
      </div>
      <Show when={canReply()}>
        <ReplyRow
          reply={props.reply}
          sendToAgent={props.sendToAgent}
          agentName={props.agentName ?? ""}
          disabled={props.disabled}
          voice={props.voice}
          voiceBusy={voiceBusy}
          onText={props.onReplyText}
          onSendToAgent={props.onSendToAgent}
          onReply={props.onReply}
        />
      </Show>
      <Show when={props.voiceError}>
        {(message) => (
          <p class="browser-comment-voice-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <ConfirmDialog
        open={deleteOpen()}
        tone="destructive"
        initialFocus="cancel"
        title={deleteTitle()}
        description={deleteDescription()}
        confirmLabel={t("browser.comment.delete")}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting();
          setDeleting(null);
          if (target === "thread") props.onRemoveComment();
          else if (target) props.onRemoveReply(target.id);
        }}
      />
    </div>
  );
}

export function BrowserCommentPreviewCard(props: BrowserCommentPreviewCardProps) {
  const { t } = useText();
  return (
    <div
      class="browser-comment-card browser-comment-preview"
      style={{ ...commentAccentStyle(props.accent), "max-height": `${props.maxHeight}px` }}
      aria-hidden="true"
    >
      <ThreadEntryHead
        name={props.author?.name ?? t("browser.comment.you")}
        createdAt={props.comment.createdAt}
        editedAt={props.comment.editedAt}
        agent={false}
        avatar={props.author?.avatar ?? null}
      />
      <p class="browser-comment-preview-text">{props.comment.text}</p>
      <span class="browser-comment-preview-replies">
        {t("browser.comment.replyCount", { count: props.comment.replies.length })}
      </span>
    </div>
  );
}

function pageHeading(page: string): string {
  try {
    const url = new URL(page);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return page;
  }
}

function CommentRow(props: {
  row: BrowserCommentListRow;
  personName: string;
  personAvatar: BrowserCommentAvatar | null;
  agentName: string | null;
  agentAvatar: BrowserCommentAvatar | null;
  accent: string | null;
  selected: boolean;
  disabled?: boolean | undefined;
  canManage: boolean;
  canResolve: boolean;
  onSelect: (commentId: string) => void;
  onResolve: (comment: BrowserCommentListRow, resolved: boolean) => void;
  onEdit: (comment: BrowserCommentListRow) => void;
  onRemove: (comment: BrowserCommentListRow) => void;
}) {
  const { t, format } = useText();
  const resolved = () => props.row.state === "resolved";
  const rowName = () => (props.row.own === true ? props.personName : props.row.authorName?.trim() || props.personName);
  return (
    <li class="browser-comment-row-item" data-selected={props.selected ? "" : undefined}>
      <div class="browser-comment-row-main-wrap">
        <Button
          variant="ghost"
          class="browser-comment-row-open"
          data-state={props.row.state}
          disabled={props.disabled}
          onClick={() => props.onSelect(props.row.id)}
        >
          <span class="browser-comment-row-content">
            <span class="browser-comment-row-head">
              <CommentAvatar avatar={props.row.own === false ? null : props.personAvatar} name={rowName()} />
              <span class="browser-comment-author">{rowName()}</span>
              <span class="browser-comment-time">{relativeTime(props.row.createdAt, t, format)}</span>
              <Show when={(props.row.state === "sent" || props.row.answered) && props.agentName}>
                <CommentAvatar avatar={props.agentAvatar} name={props.agentName ?? ""} agent />
              </Show>
              <Show when={props.row.state === "draft"}>
                <span class="browser-comment-draft">{t("browser.comment.state.draft")}</span>
              </Show>
              <Show when={props.row.hasNewReply}>
                <span class="browser-comment-new-reply" aria-hidden="true" />
              </Show>
            </span>
            <span class="browser-comment-row-text">{props.row.text}</span>
            <Show when={props.row.replies > 0}>
              <span class="browser-comment-row-meta">
                {t("browser.comment.replyCount", { count: props.row.replies })}
              </span>
            </Show>
          </span>
        </Button>
        <Show when={props.canManage}>
          <div class="browser-comment-row-actions">
            <Show when={props.canResolve}>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={resolved() ? t("browser.comment.reopen") : t("browser.comment.resolve")}
                title={resolved() ? t("browser.comment.reopen") : t("browser.comment.resolve")}
                aria-pressed={resolved() ? "true" : "false"}
                disabled={props.disabled}
                onClick={() => props.onResolve(props.row, !resolved())}
              >
                <Show when={resolved()} fallback={<Check aria-hidden="true" />}>
                  <Undo2 aria-hidden="true" />
                </Show>
              </Button>
            </Show>
            <PersonMenu
              accent={props.accent}
              thread
              canEdit
              canDelete
              onEdit={() => props.onEdit(props.row)}
              onDelete={() => props.onRemove(props.row)}
            />
          </div>
        </Show>
      </div>
    </li>
  );
}

export function BrowserCommentListCard(props: BrowserCommentListCardProps) {
  const { t } = useText();
  const personName = () => props.author?.name ?? t("browser.comment.you");
  const drafts = () => props.rows.filter((row) => row.state === "draft").length;
  interface CommentGroup {
    page: string | null;
    rows: readonly BrowserCommentListRow[];
  }
  const groups = createMemo<CommentGroup[]>(() => {
    if (props.scope === "page") return [{ page: null, rows: props.rows }];
    const byPage = new Map<string, BrowserCommentListRow[]>();
    for (const row of props.rows) {
      const list = byPage.get(row.page);
      if (list) list.push(row);
      else byPage.set(row.page, [row]);
    }
    return [...byPage].map(([page, rows]) => ({ page, rows }));
  });
  return (
    <div
      class="browser-comment-card browser-comment-list"
      style={{ ...commentAccentStyle(props.accent), "max-height": `${props.maxHeight}px` }}
    >
      <div class="browser-comment-list-head">
        <span class="browser-comment-list-title">{t("browser.comment.all")}</span>
        <div class="browser-comment-list-head-actions">
          <DropdownMenu.Root placement="bottom-end" gutter={4}>
            <DropdownMenu.Trigger
              class={buttonVariants({ variant: "ghost", size: "icon-xs" })}
              aria-label={t("browser.comment.filter")}
              title={t("browser.comment.filter")}
            >
              <Filter aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content style={commentAccentStyle(props.accent)}>
                <DropdownMenu.Item onSelect={() => props.onFilter("page", props.includeResolved)}>
                  <span
                    class="ui-menu-check browser-comment-menu-check"
                    data-checked={props.scope === "page" ? "" : undefined}
                    aria-hidden="true"
                  >
                    <Check />
                  </span>
                  {t("browser.comment.filter.thisPage")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => props.onFilter("all", props.includeResolved)}>
                  <span
                    class="ui-menu-check browser-comment-menu-check"
                    data-checked={props.scope === "all" ? "" : undefined}
                    aria-hidden="true"
                  >
                    <Check />
                  </span>
                  {t("browser.comment.filter.allPages")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.CheckboxItem
                  checked={props.includeResolved}
                  onChange={(on: boolean) => props.onFilter(props.scope, on)}
                >
                  <span
                    class="browser-comment-menu-box"
                    data-checked={props.includeResolved ? "" : undefined}
                    aria-hidden="true"
                  >
                    <Check />
                  </span>
                  {t("browser.comment.filter.showResolved")}
                </DropdownMenu.CheckboxItem>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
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
      </div>
      <Show
        when={props.rows.length > 0}
        fallback={<p class="browser-comment-list-empty">{t("browser.comment.empty")}</p>}
      >
        <div class="browser-comment-list-scroll">
          <For each={groups()}>
            {(group) => (
              <section class="browser-comment-list-group">
                <Show when={group.page}>
                  {(page) => <h3 class="browser-comment-list-group-title">{pageHeading(page())}</h3>}
                </Show>
                <ol class="browser-comment-list-items">
                  <For each={group.rows}>
                    {(row) => (
                      <CommentRow
                        row={row}
                        personName={personName()}
                        personAvatar={props.author?.avatar ?? null}
                        agentName={props.agentName}
                        agentAvatar={props.agentAvatar}
                        accent={props.accent}
                        selected={props.selectedId === row.id}
                        disabled={props.disabled}
                        canManage={props.canManage?.(row) ?? true}
                        canResolve={props.canResolve !== false}
                        onSelect={props.onSelect}
                        onResolve={props.onResolve}
                        onEdit={props.onEdit}
                        onRemove={props.onRemove}
                      />
                    )}
                  </For>
                </ol>
              </section>
            )}
          </For>
        </div>
        <Show when={props.truncated}>
          <p class="browser-comment-list-cut">{t("browser.comment.showingNewest", { count: 200 })}</p>
        </Show>
      </Show>
      <Show when={drafts() > 0 && props.canSendDrafts !== false}>
        <Button
          variant="ghost"
          class="browser-comment-send-drafts"
          size="sm"
          disabled={props.disabled}
          onClick={() => props.onSendDrafts()}
        >
          {t("browser.comment.send.drafts", { count: drafts() })}
        </Button>
      </Show>
    </div>
  );
}
