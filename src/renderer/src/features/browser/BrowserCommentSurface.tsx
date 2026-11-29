import { BROWSER_COMMENT_LIMITS, type BrowserCommentPresentation } from "@openbot/contracts/ipc";
import { BrowserCommentCard } from "@openbot/ui/features/browser/BrowserCommentCard";
import { createSignal, onSettled, Show } from "solid-js";
import { browserCommentPort } from "./browser-comment-port";

export function BrowserCommentSurface() {
  const [presentation, setPresentation] = createSignal<BrowserCommentPresentation | null>(null);
  const [text, setText] = createSignal("");
  let received = false;
  let host: HTMLDivElement | undefined;
  let frame = 0;
  let lastHeight = -1;
  let closedPinId: string | null = null;

  function apply(next: BrowserCommentPresentation | null) {
    received = true;
    if (next === null) {
      closedPinId = null;
      setText("");
      setPresentation(null);
      schedule();
      return;
    }
    if (closedPinId === next.pinId) return;
    const current = presentation();
    if (current?.pinId !== next.pinId) {
      closedPinId = null;
      setText(next.text);
    }
    setPresentation(next);
    schedule();
  }

  function send(pinId: string, action: "done" | "remove") {
    void browserCommentPort()
      .browserComment.performAction({ type: action, pinId })
      .catch(() => undefined);
    closedPinId = pinId;
    setPresentation(null);
  }

  function changeText(value: string) {
    const next = value.slice(0, BROWSER_COMMENT_LIMITS.text);
    setText(next);
    const current = presentation();
    if (current)
      void browserCommentPort()
        .browserComment.performAction({ type: "text", pinId: current.pinId, text: next })
        .catch(() => undefined);
  }

  function measure() {
    frame = 0;
    if (presentation() === null) return;
    const height =
      host?.firstElementChild instanceof HTMLElement ? host.firstElementChild.getBoundingClientRect().height : 0;
    const next = Math.max(0, Math.ceil(height));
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
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      stop();
      resize.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  });

  return (
    <div class="browser-comment-surface">
      <div class="browser-comment-card-host" ref={(element) => (host = element)}>
        <Show keyed when={presentation()?.pinId ?? "none"}>
          {(_pinId) => {
            const current = presentation();
            if (!current) return null;
            return (
              <BrowserCommentCard
                label={current.label}
                text={text()}
                onText={changeText}
                onDone={() => send(current.pinId, "done")}
                onRemove={() => send(current.pinId, "remove")}
              />
            );
          }}
        </Show>
      </div>
    </div>
  );
}
