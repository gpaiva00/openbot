import { BROWSER_ANNOTATE_MAX_PINS } from "@openbot/contracts/team-protocol/browser-annotate-v1";
import type { AppTranslate } from "@openbot/i18n";
import { Button, Input, MessageSquareText, Trash2, X } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createEffect, For, Show } from "solid-js";
import {
  BROWSER_ANNOTATE_NOTE_MAX_CHARACTERS,
  type BrowserAnnotateBarProps,
  type BrowserAnnotatePinView,
} from "./browser-full-view-types";

function pinLabel(t: AppTranslate, pin: BrowserAnnotatePinView): string {
  if (pin.role !== undefined && pin.name !== undefined)
    return t("browser.annotate.pin.target", { role: pin.role, name: pin.name });
  if (pin.role !== undefined) return t("browser.annotate.pin.role", { role: pin.role });
  if (pin.name !== undefined) return t("browser.annotate.pin.name", { name: pin.name });
  return t("browser.annotate.pin.spot");
}

export function BrowserAnnotateBar(props: BrowserAnnotateBarProps) {
  const { t } = useText();
  const inputs = new Map<string, HTMLInputElement>();
  let bar: HTMLDivElement | undefined;
  let knownIds: readonly string[] = [];
  createEffect(
    () => props.pins.map((pin) => pin.id).join("\n"),
    () => {
      const ids = props.pins.map((pin) => pin.id);
      for (const id of [...inputs.keys()]) {
        if (!ids.includes(id)) inputs.delete(id);
      }
      const added = ids.find((id) => !knownIds.includes(id));
      knownIds = ids;
      if (added === undefined) return;
      const input = inputs.get(added);
      input?.scrollIntoView({ block: "nearest" });
      if (bar?.contains(document.activeElement) === true) input?.focus();
    },
  );
  return (
    <div
      class="browser-annotate-bar"
      ref={(element) => {
        bar = element;
      }}
    >
      <Show
        when={props.active}
        fallback={
          <div class="browser-annotate-head">
            <span class="browser-annotate-text">{t("browser.annotate.intro", { name: props.agentName })}</span>
            <Button size="sm" loading={props.pending} onClick={() => props.onStart()}>
              <MessageSquareText aria-hidden="true" />
              {t("browser.annotate.start")}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("common.close")}
              title={t("common.close")}
              disabled={props.pending}
              onClick={() => props.onClose()}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        }
      >
        <div class="browser-annotate-head">
          <span class="browser-annotate-text">{t("browser.annotate.active")}</span>
          <Show when={props.pins.length >= BROWSER_ANNOTATE_MAX_PINS}>
            <span class="browser-annotate-limit">
              {t("browser.annotate.limit", { max: BROWSER_ANNOTATE_MAX_PINS })}
            </span>
          </Show>
        </div>
        <ol class="browser-annotate-list">
          <For each={props.pins}>
            {(pin, index) => {
              const number = () => index() + 1;
              return (
                <li class="browser-annotate-pin">
                  <span class="browser-annotate-number" aria-hidden="true">
                    {number()}
                  </span>
                  <span class="browser-annotate-target">{pinLabel(t, pin)}</span>
                  <Input
                    class="browser-annotate-note"
                    size="sm"
                    value={props.notes[pin.id] ?? ""}
                    maxlength={BROWSER_ANNOTATE_NOTE_MAX_CHARACTERS}
                    placeholder={t("browser.annotate.note.placeholder")}
                    disabled={props.pending}
                    aria-label={t("browser.annotate.note.label", { number: number() })}
                    onValueChange={(value) => props.onNote(pin.id, value)}
                    ref={(element) => {
                      inputs.set(pin.id, element);
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("browser.annotate.remove", { number: number() })}
                    title={t("browser.annotate.remove", { number: number() })}
                    disabled={props.pending}
                    onClick={() => props.onRemove(pin.id)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              );
            }}
          </For>
        </ol>
        <div class="browser-annotate-actions">
          <Button
            size="sm"
            loading={props.pending}
            disabled={props.pins.length === 0 || props.pending}
            onClick={() => props.onSend()}
          >
            {t("browser.annotate.send")}
          </Button>
          <Button variant="ghost" size="sm" disabled={props.pending} onClick={() => props.onClose()}>
            {t("browser.annotate.discard")}
          </Button>
        </div>
      </Show>
    </div>
  );
}
