import { BROWSER_COMMENT_LIMITS } from "@openbot/contracts/ipc";
import { Button, Textarea, Trash2 } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { onSettled } from "solid-js";

export interface BrowserCommentCardProps {
  label: string | null;
  text: string;
  disabled?: boolean;
  onText: (text: string) => void;
  onDone: () => void;
  onRemove: () => void;
}

export function BrowserCommentCard(props: BrowserCommentCardProps) {
  const { t } = useText();
  let input: HTMLTextAreaElement | undefined;
  onSettled(() => {
    requestAnimationFrame(() => input?.focus());
  });
  return (
    <div class="browser-comment-card">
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
            if (props.text.length === 0) props.onRemove();
            else props.onDone();
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            props.onDone();
          }
        }}
      />
      <div class="browser-comment-actions">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("browser.comment.remove")}
          title={t("browser.comment.remove")}
          disabled={props.disabled}
          onClick={() => props.onRemove()}
        >
          <Trash2 aria-hidden="true" />
        </Button>
        <Button size="sm" disabled={props.disabled} onClick={() => props.onDone()}>
          {t("browser.comment.done")}
        </Button>
      </div>
    </div>
  );
}
