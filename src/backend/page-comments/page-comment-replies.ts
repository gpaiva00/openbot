import type { PageComment } from "@openbot/contracts/ipc";

export type PageCommentReplyStatus = "replied" | "not-found" | "not-added";

export type PageCommentReplyRefusal = "external" | "channel" | null;

export function pageCommentReplyStatus(
  comment: PageComment | null,
  agentId: string,
  added: boolean,
): PageCommentReplyStatus {
  if (!comment || comment.agentId !== agentId) return "not-found";
  return added ? "replied" : "not-added";
}

export function pageCommentReplyRefusal(input: { external: boolean; channel: boolean }): PageCommentReplyRefusal {
  if (input.external) return "external";
  if (input.channel) return "channel";
  return null;
}
