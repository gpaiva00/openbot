import type {
  PageComment,
  PageCommentListAllInput,
  PageCommentListAllResult,
  PageCommentMarkSentInput,
  PageCommentRemoveInput,
  PageCommentRemoveReplyInput,
  PageCommentReplyInput,
  PageCommentResolveInput,
  PageCommentUpdateReplyInput,
  PageCommentUpdateTextInput,
} from "@openbot/contracts/ipc";
import {
  decodePageCommentsCapture,
  decodePageCommentsComment,
  decodePageCommentsHover,
  decodePageCommentsList,
  decodePageCommentsListAll,
  decodePageCommentsState,
  PAGE_COMMENTS_ROUTES,
  type PageCommentsWireComment,
  type PageCommentsWirePin,
  type PageCommentsWireState,
} from "@openbot/contracts/team-protocol/page-comments-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/webrtc-framing";

export type PageCommentsRequest = (
  method: "POST",
  path: string,
  body?: TeamProtocolV2Json,
) => Promise<TeamProtocolV2Json>;

export function createPageCommentsRequests(request: PageCommentsRequest) {
  const decodeComment = (value: unknown): PageComment => pageCommentFromWire(decodePageCommentsComment(value));
  return {
    async start(tabId: string): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.start, { tabId });
    },
    async stop(tabId: string): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.stop, { tabId });
    },
    async state(tabId: string): Promise<PageCommentsWireState> {
      return decodePageCommentsState(await request("POST", PAGE_COMMENTS_ROUTES.state, { tabId }));
    },
    async list(tabId: string): Promise<PageComment[]> {
      return decodePageCommentsList(await request("POST", PAGE_COMMENTS_ROUTES.list, { tabId })).comments.map(
        pageCommentFromWire,
      );
    },
    async listAll(input: PageCommentListAllInput): Promise<PageCommentListAllResult> {
      const result = decodePageCommentsListAll(await request("POST", PAGE_COMMENTS_ROUTES.listAll, { ...input }));
      return { comments: result.comments.map(pageCommentFromWire), truncated: result.truncated };
    },
    async create(tabId: string, pinId: string, text: string): Promise<PageComment> {
      return decodeComment(await request("POST", PAGE_COMMENTS_ROUTES.create, { tabId, pinId, text }));
    },
    async updateText(input: PageCommentUpdateTextInput): Promise<PageComment> {
      return decodeComment(await request("POST", PAGE_COMMENTS_ROUTES.update, { ...input }));
    },
    async remove(input: PageCommentRemoveInput): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.remove, { ...input });
    },
    async resolve(input: PageCommentResolveInput): Promise<PageComment> {
      return decodeComment(await request("POST", PAGE_COMMENTS_ROUTES.resolve, { ...input }));
    },
    async reply(input: PageCommentReplyInput): Promise<PageComment> {
      return decodeComment(await request("POST", PAGE_COMMENTS_ROUTES.reply, { ...input }));
    },
    async updateReply(input: PageCommentUpdateReplyInput): Promise<PageComment> {
      return decodeComment(await request("POST", PAGE_COMMENTS_ROUTES.replyUpdate, { ...input }));
    },
    async removeReply(input: PageCommentRemoveReplyInput): Promise<PageComment> {
      return decodeComment(await request("POST", PAGE_COMMENTS_ROUTES.replyRemove, { ...input }));
    },
    async markSent(input: PageCommentMarkSentInput): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.markSent, {
        commentIds: input.commentIds,
        messageId: input.messageId,
      });
    },
    async capture(tabId: string): Promise<string | null> {
      return decodePageCommentsCapture(await request("POST", PAGE_COMMENTS_ROUTES.capture, { tabId })).image;
    },
    async pinRemove(tabId: string, pinId: string): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.pinRemove, { tabId, pinId });
    },
    async scroll(tabId: string, commentId: string): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.scroll, { tabId, commentId });
    },
    async hover(tabId: string, x: number, y: number): Promise<string | null> {
      return decodePageCommentsHover(await request("POST", PAGE_COMMENTS_ROUTES.hover, { tabId, x, y })).commentId;
    },
    async seen(commentIds: string[]): Promise<void> {
      await request("POST", PAGE_COMMENTS_ROUTES.seen, { commentIds });
    },
    pinOf(state: PageCommentsWireState): PageCommentsWirePin[] {
      return state.pin ? [state.pin] : [];
    },
  };
}

function pageCommentFromWire(comment: PageCommentsWireComment): PageComment {
  return {
    id: comment.id,
    agentId: comment.agentId,
    page: comment.page,
    x: comment.x,
    y: comment.y,
    role: comment.role,
    name: comment.name,
    anchor: null,
    text: comment.text,
    state: comment.state,
    messageId: comment.messageId,
    authorMemberId: comment.authorMemberId,
    authorName: comment.authorName,
    own: comment.own,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    editedAt: comment.editedAt,
    replies: comment.replies,
  };
}
