import { Button, buttonVariants, ChevronDown, MessageSquareText, Popover } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, For, Show } from "solid-js";
import type { BrowserCommentRow, BrowserCommentsProps } from "./browser-full-view-types";
import { useBrowserPageCover } from "./browser-page-cover";

const STATE_KEY = {
  draft: "browser.comment.state.draft",
  sent: "browser.comment.state.sent",
  resolved: "browser.comment.state.resolved",
} as const;

function CommentRow(props: { row: BrowserCommentRow; onSelect: (commentId: string) => void }) {
  const { t } = useText();
  return (
    <Button
      variant="ghost"
      class="browser-comment-row"
      data-state={props.row.state}
      onClick={() => props.onSelect(props.row.id)}
    >
      <span class="browser-comment-row-number" aria-hidden="true">
        {props.row.number}
      </span>
      <span class="browser-comment-row-main">
        <span class="browser-comment-row-text">{props.row.text}</span>
        <span class="browser-comment-row-meta">
          {t(STATE_KEY[props.row.state])}
          <Show when={props.row.replies > 0}> · {t("browser.comment.replyCount", { count: props.row.replies })}</Show>
          <Show when={!props.row.onPage}> · {t("browser.comment.notOnPage")}</Show>
        </span>
      </span>
    </Button>
  );
}

export function BrowserCommentButton(props: { comments: BrowserCommentsProps }) {
  const { t } = useText();
  const [listOpen, setListOpen] = createSignal(false);
  useBrowserPageCover(listOpen);
  const unresolved = () => props.comments.rows.filter((row) => row.state !== "resolved");
  const resolved = () => props.comments.rows.filter((row) => row.state === "resolved");
  const choose = (commentId: string) => {
    setListOpen(false);
    props.comments.onSelect(commentId);
  };
  return (
    <div class="browser-comment-control">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("browser.comment.toggle")}
        title={t("browser.comment.toggle")}
        aria-pressed={props.comments.active ? "true" : "false"}
        data-active={props.comments.active ? "" : undefined}
        onClick={() => props.comments.onToggle()}
      >
        <MessageSquareText aria-hidden="true" />
        <Show when={props.comments.unresolvedCount > 0}>
          <span class="browser-comment-dot" aria-hidden="true" />
        </Show>
      </Button>
      <Popover.Root open={listOpen()} onOpenChange={setListOpen} placement="bottom-end" gutter={4}>
        <Popover.Trigger
          class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label={t("browser.comment.showAll", { count: unresolved().length })}
          title={t("browser.comment.showAll", { count: unresolved().length })}
        >
          <ChevronDown aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content class="ui-popover-menu-surface browser-comment-list">
            <Popover.Title class="browser-comment-list-title">
              {t("browser.comment.showAll", { count: unresolved().length })}
            </Popover.Title>
            <Show
              when={props.comments.rows.length > 0}
              fallback={<p class="browser-comment-list-empty">{t("browser.comment.empty")}</p>}
            >
              <ol class="browser-comment-list-items">
                <For each={unresolved()}>
                  {(row) => (
                    <li>
                      <CommentRow row={row} onSelect={choose} />
                    </li>
                  )}
                </For>
              </ol>
              <Show when={resolved().length > 0}>
                <details class="browser-comment-resolved">
                  <summary>{t("browser.comment.resolvedGroup", { count: resolved().length })}</summary>
                  <ol class="browser-comment-list-items">
                    <For each={resolved()}>
                      {(row) => (
                        <li>
                          <CommentRow row={row} onSelect={choose} />
                        </li>
                      )}
                    </For>
                  </ol>
                </details>
              </Show>
            </Show>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
