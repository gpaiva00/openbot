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

export function browserCommentViewHeight(
  cardHeight: number,
  menuHeights: readonly number[],
  maxHeight: number,
): number {
  const wanted = Math.max(cardHeight, ...menuHeights);
  return Math.max(0, Math.ceil(Math.min(wanted, maxHeight)));
}
