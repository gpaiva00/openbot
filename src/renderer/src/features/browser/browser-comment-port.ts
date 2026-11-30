import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export interface BrowserCommentPort {
  browserComment: Pick<
    OpenBotDesktopApi["browserComment"],
    "getPresentation" | "onPresentation" | "getPanel" | "onPanel" | "performAction" | "setModal" | "setHeight"
  >;
}

export function browserCommentPort(): BrowserCommentPort {
  return window.openbot;
}
