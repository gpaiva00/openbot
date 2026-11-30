import { Button, ChevronDown, MessageCircle } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { Show } from "solid-js";
import type { BrowserCommentsProps } from "./browser-full-view-types";

export function BrowserCommentButton(props: { comments: BrowserCommentsProps }) {
  const { t } = useText();
  const label = () =>
    props.comments.paused
      ? t("browser.comment.paused", { name: props.comments.agentName })
      : t("browser.comment.toggle");
  return (
    <div class="browser-comment-control" style={{ "--browser-comment-accent": props.comments.accent ?? "#2563eb" }}>
      <Show when={props.comments.canWrite !== false}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label()}
          title={label()}
          aria-pressed={props.comments.active ? "true" : "false"}
          data-active={props.comments.active ? "" : undefined}
          data-paused={props.comments.paused ? "" : undefined}
          onClick={() => props.comments.onToggle()}
        >
          <MessageCircle aria-hidden="true" />
          <Show when={props.comments.unresolvedCount > 0}>
            <span class="browser-comment-dot" aria-hidden="true" />
          </Show>
        </Button>
      </Show>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("browser.comment.showAll", { count: props.comments.unresolvedCount })}
        title={t("browser.comment.showAll", { count: props.comments.unresolvedCount })}
        onClick={() => props.comments.onShowList()}
      >
        <ChevronDown class="browser-comment-chevron" aria-hidden="true" />
      </Button>
    </div>
  );
}
