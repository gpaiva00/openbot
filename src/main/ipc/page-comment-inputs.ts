import {
  isPageCommentCreateInput,
  isPageCommentListInput,
  isPageCommentListPagesInput,
  isPageCommentMarkSentInput,
  isPageCommentRemoveInput,
  isPageCommentReplyInput,
  isPageCommentResolveInput,
  isPageCommentUpdateTextInput,
  type PageCommentCreateInput,
  type PageCommentListInput,
  type PageCommentListPagesInput,
  type PageCommentMarkSentInput,
  type PageCommentRemoveInput,
  type PageCommentReplyInput,
  type PageCommentResolveInput,
  type PageCommentUpdateTextInput,
} from "@openbot/contracts/ipc";

export function parsePageCommentCreate(value: unknown): PageCommentCreateInput {
  if (!isPageCommentCreateInput(value)) throw new Error("Invalid page comment create request.");
  return value;
}

export function parsePageCommentList(value: unknown): PageCommentListInput {
  if (!isPageCommentListInput(value)) throw new Error("Invalid page comment list request.");
  return value;
}

export function parsePageCommentMarkSent(value: unknown): PageCommentMarkSentInput {
  if (!isPageCommentMarkSentInput(value)) throw new Error("Invalid page comment sent request.");
  return value;
}

export function parsePageCommentListPages(value: unknown): PageCommentListPagesInput {
  if (!isPageCommentListPagesInput(value)) throw new Error("Invalid page comment pages request.");
  return value;
}

export function parsePageCommentUpdateText(value: unknown): PageCommentUpdateTextInput {
  if (!isPageCommentUpdateTextInput(value)) throw new Error("Invalid page comment text request.");
  return value;
}

export function parsePageCommentRemove(value: unknown): PageCommentRemoveInput {
  if (!isPageCommentRemoveInput(value)) throw new Error("Invalid page comment remove request.");
  return value;
}

export function parsePageCommentResolve(value: unknown): PageCommentResolveInput {
  if (!isPageCommentResolveInput(value)) throw new Error("Invalid page comment resolve request.");
  return value;
}

export function parsePageCommentReply(value: unknown): PageCommentReplyInput {
  if (!isPageCommentReplyInput(value)) throw new Error("Invalid page comment reply request.");
  return value;
}
