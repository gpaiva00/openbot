import type { IpcMainInvokeEvent } from "electron";
import { runCauseEffect } from "../../backend/effect-boundary";
import { type BrowserCommentOverlay, requireBrowserCommentSender } from "../browser-comment-overlay";
import {
  parseBrowserCommentAction,
  parseBrowserCommentHeight,
  parseBrowserCommentPanelPresentation,
  parseBrowserCommentPresentation,
} from "./app-inputs";
import { authorizedHandler, eventHandler, type IpcGroupHandlers } from "./define-ipc-group";

export interface BrowserCommentIpcDependencies {
  browserComment: Pick<
    BrowserCommentOverlay,
    | "mainRendererIds"
    | "overlayRendererIds"
    | "presentation"
    | "panel"
    | "publish"
    | "publishPanel"
    | "performAction"
    | "setHeight"
    | "setModal"
    | "viewOf"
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
      publishPanel: authorizedHandler(fromMainRenderer, parseBrowserCommentPanelPresentation, (_event, presentation) =>
        runCauseEffect(browserComment.publishPanel(presentation)),
      ),
      getPresentation: eventHandler((event) => {
        fromOverlayRenderer(event);
        return browserComment.presentation;
      }),
      getPanel: eventHandler((event) => {
        fromOverlayRenderer(event);
        return browserComment.panel;
      }),
      performAction: authorizedHandler(fromOverlayRenderer, parseBrowserCommentAction, (event, action) => {
        const view = browserComment.viewOf(event.sender.id);
        if (!view) throw new Error("Rejected browser comment IPC request outside the browser comment overlay.");
        browserComment.performAction(action, view);
      }),
      setModal: authorizedHandler(
        fromOverlayRenderer,
        (value) => {
          if (typeof value !== "boolean") throw new Error("Invalid browser comment modal request.");
          return value;
        },
        (_event, modal) => browserComment.setModal(modal),
      ),
      setHeight: authorizedHandler(fromOverlayRenderer, parseBrowserCommentHeight, (event, height) => {
        const view = browserComment.viewOf(event.sender.id);
        if (!view) throw new Error("Rejected browser comment IPC request outside the browser comment overlay.");
        browserComment.setHeight(height, view);
      }),
    },
  };
}
