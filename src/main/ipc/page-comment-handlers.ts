import type { PageComment } from "@openbot/contracts/ipc";
import {
  decodePageCommentsComment,
  decodePageCommentsList,
  decodePageCommentsListAll,
  PAGE_COMMENTS_CAPABILITY,
  PAGE_COMMENTS_ROUTES,
} from "@openbot/contracts/team-protocol/page-comments-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/webrtc-framing";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { IpcMainInvokeEvent } from "electron";
import type { BrowserHost } from "../../backend/browser-host";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { PageCommentOperations } from "../../backend/page-comments/page-comment-store";
import type { AgentFolders } from "../agent-folders";
import { acceptEmpty } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { authorizedHandler, type IpcGroupHandlers } from "./define-ipc-group";
import {
  parsePageCommentCreate,
  parsePageCommentList,
  parsePageCommentListAll,
  parsePageCommentListPages,
  parsePageCommentMarkSent,
  parsePageCommentRemove,
  parsePageCommentRemoveReply,
  parsePageCommentReply,
  parsePageCommentResolve,
  parsePageCommentUpdateReply,
  parsePageCommentUpdateText,
} from "./page-comment-inputs";
import { routeToServer } from "./route-to-server";

export interface PageCommentIpcDependencies {
  pageComments: PageCommentOperations;
  browser: Pick<BrowserHost, "annotatePage" | "annotatePin" | "removeAnnotatePin">;
  agents: Pick<AgentFolders, "requireAgent">;
  remoteServers: Pick<RemoteServerManager, "activeServerId" | "supportsCapability" | "request">;
  mainRendererIds: () => ReadonlySet<number>;
}

export function pageCommentIpcHandlers({
  pageComments,
  browser,
  agents,
  remoteServers,
  mainRendererIds,
}: PageCommentIpcDependencies): Pick<IpcGroupHandlers, "pageComments"> {
  const fromMainRenderer = (event: IpcMainInvokeEvent) => {
    if (!mainRendererIds().has(event.sender.id))
      throw new Error("Rejected page comment IPC request outside the main renderer.");
  };

  async function ownedComment(commentId: string): Promise<PageComment> {
    const comment = await Effect.runPromise(pageComments.get(commentId));
    agents.requireAgent(comment.agentId);
    return comment;
  }

  const decodePageComment = (value: unknown): PageComment => pageCommentFromWire(decodePageCommentsComment(value));

  const pageCommentRequest = async <Result>(
    serverId: string,
    route: string,
    decode: (value: unknown) => Result,
    body: TeamProtocolV2Json,
  ): Promise<Result> => {
    if (!remoteServers.supportsCapability(serverId, PAGE_COMMENTS_CAPABILITY))
      throw new Error(sourceText("error.backend.browserAnnotateUnsupported"));
    return runCauseEffect(remoteServers.request(serverId, route, decode, { method: "POST", body }));
  };

  return {
    pageComments: {
      create: authorizedHandler(fromMainRenderer, parsePageCommentCreate, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: () => {
            const pin = browser.annotatePin(input.tabId, input.pinId, { kind: "local" });
            if (!pin) throw new Error(sourceText("error.backend.browserAnnotateUnavailable"));
            agents.requireAgent(pin.agentId);
            return Effect.runPromise(pageComments.create(pin, input.text)).then((comment) => {
              browser.removeAnnotatePin(input.tabId, input.pinId, { kind: "local" });
              return comment;
            });
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.create, decodePageComment, {
              tabId: input.tabId,
              pinId: input.pinId,
              text: input.text,
            }),
        }),
      ),
      list: authorizedHandler(fromMainRenderer, parsePageCommentList, (_event, input) =>
        routeToServer<PageComment[]>(remoteServers.activeServerId, {
          local: () => {
            const target = browser.annotatePage(input.tabId);
            if (!target) return [];
            agents.requireAgent(target.agentId);
            return Effect.runPromise(pageComments.list(target.agentId, target.page));
          },
          remote: async (serverId) => {
            const result = await pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.list, decodePageCommentsList, {
              tabId: input.tabId,
            });
            return result.comments.map(pageCommentFromWire);
          },
        }),
      ),
      listPages: authorizedHandler(fromMainRenderer, parsePageCommentListPages, (_event, input) => {
        agents.requireAgent(input.agentId);
        return Effect.runPromise(pageComments.listPages(input.agentId));
      }),
      listAll: authorizedHandler(fromMainRenderer, parsePageCommentListAll, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: () => {
            agents.requireAgent(input.agentId);
            return Effect.runPromise(pageComments.listAll(input.agentId, input.includeResolved));
          },
          remote: async (serverId) => {
            const result = await pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.listAll, decodePageCommentsListAll, {
              agentId: input.agentId,
              includeResolved: input.includeResolved,
            });
            return { comments: result.comments.map(pageCommentFromWire), truncated: result.truncated };
          },
        }),
      ),
      updateText: authorizedHandler(fromMainRenderer, parsePageCommentUpdateText, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: async () => {
            await ownedComment(input.commentId);
            return Effect.runPromise(pageComments.updateText(input.commentId, input.text));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.update, decodePageComment, {
              commentId: input.commentId,
              text: input.text,
            }),
        }),
      ),
      updateReply: authorizedHandler(fromMainRenderer, parsePageCommentUpdateReply, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: async () => {
            await ownedComment(input.commentId);
            return Effect.runPromise(pageComments.updateReply(input.commentId, input.replyId, input.text));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.replyUpdate, decodePageComment, {
              commentId: input.commentId,
              replyId: input.replyId,
              text: input.text,
            }),
        }),
      ),
      removeReply: authorizedHandler(fromMainRenderer, parsePageCommentRemoveReply, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: async () => {
            await ownedComment(input.commentId);
            return Effect.runPromise(pageComments.removeReply(input.commentId, input.replyId));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.replyRemove, decodePageComment, {
              commentId: input.commentId,
              replyId: input.replyId,
            }),
        }),
      ),
      remove: authorizedHandler(fromMainRenderer, parsePageCommentRemove, (_event, input) =>
        routeToServer<void>(remoteServers.activeServerId, {
          local: async () => {
            await ownedComment(input.commentId);
            await Effect.runPromise(pageComments.remove(input.commentId));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.remove, acceptEmpty, { commentId: input.commentId }),
        }),
      ),
      resolve: authorizedHandler(fromMainRenderer, parsePageCommentResolve, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: async () => {
            await ownedComment(input.commentId);
            return Effect.runPromise(pageComments.resolve(input.commentId, input.resolved));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.resolve, decodePageComment, {
              commentId: input.commentId,
              resolved: input.resolved,
            }),
        }),
      ),
      reply: authorizedHandler(fromMainRenderer, parsePageCommentReply, (_event, input) =>
        routeToServer(remoteServers.activeServerId, {
          local: async () => {
            await ownedComment(input.commentId);
            return Effect.runPromise(pageComments.addReply(input.commentId, "user", input.text));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.reply, decodePageComment, {
              commentId: input.commentId,
              text: input.text,
            }),
        }),
      ),
      markSent: authorizedHandler(fromMainRenderer, parsePageCommentMarkSent, (_event, input) =>
        routeToServer<void>(remoteServers.activeServerId, {
          local: async () => {
            const comments = await Promise.all(input.commentIds.map((commentId) => ownedComment(commentId)));
            const [first] = comments;
            if (!first || comments.some((comment) => comment.agentId !== first.agentId))
              throw new Error("The comments belong to different agents.");
            await Effect.runPromise(pageComments.markSent(first.agentId, input.commentIds, input.messageId));
          },
          remote: (serverId) =>
            pageCommentRequest(serverId, PAGE_COMMENTS_ROUTES.markSent, acceptEmpty, {
              commentIds: input.commentIds,
              messageId: input.messageId,
            }),
        }),
      ),
    },
  };
}

function pageCommentFromWire(comment: ReturnType<typeof decodePageCommentsComment>): PageComment {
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
