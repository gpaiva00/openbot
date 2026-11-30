export interface BrowserCommentSelectionState {
  listOpen: boolean;
  composeOpen: boolean;
  threadCommentId: string | null;
  previewCommentId: string | null;
}

export function commentNeedsNavigation(currentPage: string | null, commentPage: string): boolean {
  return currentPage !== null && currentPage !== commentPage;
}

export function commentSelectionState<State extends BrowserCommentSelectionState>(
  state: State,
  commentId: string,
): State {
  return {
    ...state,
    threadCommentId: commentId,
    previewCommentId: null,
    composeOpen: false,
  };
}

export { browserCommentViewHeight } from "@openbot/ui/features/browser/browser-comment-layout";
