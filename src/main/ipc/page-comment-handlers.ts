import type { PageComment } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import type { IpcMainInvokeEvent } from "electron";
import type { BrowserHost } from "../../backend/browser-host";
import type { PageCommentOperations } from "../../backend/page-comments/page-comment-store";
import type { AgentFolders } from "../agent-folders";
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

export interface PageCommentIpcDependencies {
  pageComments: PageCommentOperations;
  browser: Pick<BrowserHost, "annotatePage" | "annotatePin" | "removeAnnotatePin">;
  agents: Pick<AgentFolders, "requireAgent">;
  mainRendererIds: () => ReadonlySet<number>;
}

export function pageCommentIpcHandlers({
  pageComments,
  browser,
  agents,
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

  return {
    pageComments: {
      create: authorizedHandler(fromMainRenderer, parsePageCommentCreate, (_event, input) => {
        const pin = browser.annotatePin(input.tabId, input.pinId, { kind: "local" });
        if (!pin) throw new Error(sourceText("error.backend.browserAnnotateUnavailable"));
        agents.requireAgent(pin.agentId);
        return Effect.runPromise(pageComments.create(pin, input.text)).then((comment) => {
          browser.removeAnnotatePin(input.tabId, input.pinId, { kind: "local" });
          return comment;
        });
      }),
      list: authorizedHandler(fromMainRenderer, parsePageCommentList, (_event, input) => {
        const target = browser.annotatePage(input.tabId);
        if (!target) return [];
        agents.requireAgent(target.agentId);
        return Effect.runPromise(pageComments.list(target.agentId, target.page));
      }),
      listPages: authorizedHandler(fromMainRenderer, parsePageCommentListPages, (_event, input) => {
        agents.requireAgent(input.agentId);
        return Effect.runPromise(pageComments.listPages(input.agentId));
      }),
      listAll: authorizedHandler(fromMainRenderer, parsePageCommentListAll, (_event, input) => {
        agents.requireAgent(input.agentId);
        return Effect.runPromise(pageComments.listAll(input.agentId, input.includeResolved));
      }),
      updateText: authorizedHandler(fromMainRenderer, parsePageCommentUpdateText, async (_event, input) => {
        await ownedComment(input.commentId);
        return Effect.runPromise(pageComments.updateText(input.commentId, input.text));
      }),
      updateReply: authorizedHandler(fromMainRenderer, parsePageCommentUpdateReply, async (_event, input) => {
        await ownedComment(input.commentId);
        return Effect.runPromise(pageComments.updateReply(input.commentId, input.replyId, input.text));
      }),
      removeReply: authorizedHandler(fromMainRenderer, parsePageCommentRemoveReply, async (_event, input) => {
        await ownedComment(input.commentId);
        return Effect.runPromise(pageComments.removeReply(input.commentId, input.replyId));
      }),
      remove: authorizedHandler(fromMainRenderer, parsePageCommentRemove, async (_event, input) => {
        await ownedComment(input.commentId);
        await Effect.runPromise(pageComments.remove(input.commentId));
      }),
      resolve: authorizedHandler(fromMainRenderer, parsePageCommentResolve, async (_event, input) => {
        await ownedComment(input.commentId);
        return Effect.runPromise(pageComments.resolve(input.commentId, input.resolved));
      }),
      reply: authorizedHandler(fromMainRenderer, parsePageCommentReply, async (_event, input) => {
        await ownedComment(input.commentId);
        return Effect.runPromise(pageComments.addReply(input.commentId, "user", input.text));
      }),
      markSent: authorizedHandler(fromMainRenderer, parsePageCommentMarkSent, async (_event, input) => {
        const comments = await Promise.all(input.commentIds.map((commentId) => ownedComment(commentId)));
        const [first] = comments;
        if (!first || comments.some((comment) => comment.agentId !== first.agentId))
          throw new Error("The comments belong to different agents.");
        await Effect.runPromise(pageComments.markSent(first.agentId, input.commentIds, input.messageId));
      }),
    },
  };
}
