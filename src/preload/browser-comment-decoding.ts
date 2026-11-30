import {
  type BrowserCommentAction,
  type BrowserCommentListPresentation,
  type BrowserCommentPresentation,
  isBrowserCommentAction,
  isBrowserCommentPresentation,
} from "@openbot/contracts/ipc";

export function decodeBrowserCommentPresentation(value: unknown): BrowserCommentPresentation | null {
  if (value === null) return null;
  if (!isBrowserCommentPresentation(value)) throw new Error("Invalid browser comment presentation.");
  return value;
}

export function decodeBrowserCommentPanel(value: unknown): BrowserCommentListPresentation | null {
  if (value === null) return null;
  if (!isBrowserCommentPresentation(value) || value.kind !== "list") throw new Error("Invalid browser comment panel.");
  return value;
}

export function decodeBrowserCommentAction(value: unknown): BrowserCommentAction {
  if (isBrowserCommentAction(value)) return value;
  throw new Error("Invalid browser comment action.");
}
