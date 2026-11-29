import type { IpcMainInvokeEvent } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import { type BrowserCommentOverlay, requireBrowserCommentSender } from "../browser-comment-overlay";
import { parseBrowserCommentAction, parseBrowserCommentHeight, parseBrowserCommentPresentation } from "./app-inputs";
import { authorizedHandler, eventHandler, type IpcGroupHandlers } from "./define-ipc-group";

export interface BrowserCommentIpcDependencies {
  browserComment: Pick<
    BrowserCommentOverlay,
    "mainRendererIds" | "overlayRendererIds" | "presentation" | "publish" | "performAction" | "setHeight"
  >;
}

export function browserCommentIpcHandlers({
  browserComment,
}: BrowserCommentIpcDependencies): Pick<IpcGroupHandlers, "browserComment"> {
  const fromMainRenderer = (event: IpcMainInvokeEvent) =>
    requireBrowserCommentSender(event.sender.id, browserComment.mainRendererIds, "main renderer");
  const fromOverlayRenderer = (event: IpcMainInvokeEvent) =>
    requireBrowserCommentSender(event.sender.id, browserComment.overlayRendererIds, "browser comment overlay");

  return {
    browserComment: {
      publishPresentation: authorizedHandler(
        fromMainRenderer,
        parseBrowserCommentPresentation,
        (_event, presentation) => runCauseEffect(browserComment.publish(presentation)),
      ),
      getPresentation: eventHandler((event) => {
        fromOverlayRenderer(event);
        return browserComment.presentation;
      }),
      performAction: authorizedHandler(fromOverlayRenderer, parseBrowserCommentAction, (_event, action) =>
        browserComment.performAction(action),
      ),
      setHeight: authorizedHandler(fromOverlayRenderer, parseBrowserCommentHeight, (_event, height) =>
        browserComment.setHeight(height),
      ),
    },
  };
}
