import { isPageComment, isPageCommentChange, isPageCommentList, isPageCommentPages } from "@openbot/contracts/ipc";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";

export const decodePageComment = guardedDecoder(isPageComment, "page comment response");
export const decodePageCommentList = guardedDecoder(isPageCommentList, "page comment list response");
export const decodePageCommentPages = guardedDecoder(isPageCommentPages, "page comment pages response");
export const decodePageCommentChange = guardedDecoder(isPageCommentChange, "page comment change");
