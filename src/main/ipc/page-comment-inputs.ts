import {
  isPageCommentCreateInput,
  isPageCommentListAllInput,
  isPageCommentListInput,
  isPageCommentListPagesInput,
  isPageCommentMarkSentInput,
  isPageCommentRemoveInput,
  isPageCommentRemoveReplyInput,
  isPageCommentReplyInput,
  isPageCommentResolveInput,
  isPageCommentUpdateReplyInput,
  isPageCommentUpdateTextInput,
  type PageCommentCreateInput,
  type PageCommentListAllInput,
  type PageCommentListInput,
  type PageCommentListPagesInput,
  type PageCommentMarkSentInput,
  type PageCommentRemoveInput,
  type PageCommentRemoveReplyInput,
  type PageCommentReplyInput,
  type PageCommentResolveInput,
  type PageCommentUpdateReplyInput,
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

export function parsePageCommentListAll(value: unknown): PageCommentListAllInput {
  if (!isPageCommentListAllInput(value)) throw new Error("Invalid page comment list all request.");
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

export function parsePageCommentUpdateReply(value: unknown): PageCommentUpdateReplyInput {
  if (!isPageCommentUpdateReplyInput(value)) throw new Error("Invalid page comment update reply request.");
  return value;
}

export function parsePageCommentRemoveReply(value: unknown): PageCommentRemoveReplyInput {
  if (!isPageCommentRemoveReplyInput(value)) throw new Error("Invalid page comment remove reply request.");
  return value;
}
