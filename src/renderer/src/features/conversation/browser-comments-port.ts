import type {
  BrowserAnnotateComment,
  BrowserAnnotatePin,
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
import type { PageCommentsWireState } from "@openbot/contracts/team-protocol/page-comments-v1";
import type { ConversationRuntime } from "./conversation-runtime";

export type BrowserCommentPortal = "local" | "remote";

export interface BrowserCommentStateSnapshot {
  active: boolean;
  paused: boolean;
  pin: BrowserAnnotatePin | null;
  comments: BrowserAnnotateComment[];
  page: string | null;
  scrollX: number | null;
  scrollY: number | null;
  viewportWidth: number | null;
  viewportHeight: number | null;
}

export interface BrowserCommentsPort {
  kind: BrowserCommentPortal;
  start(tabId: string): Promise<void>;
  stop(tabId: string): Promise<void>;
  state(tabId: string): Promise<BrowserCommentStateSnapshot>;
  list(tabId: string): Promise<PageComment[]>;
  listAll(input: PageCommentListAllInput): Promise<PageCommentListAllResult>;
  create(tabId: string, pinId: string, text: string): Promise<PageComment>;
  updateText(input: PageCommentUpdateTextInput): Promise<PageComment>;
  updateReply(input: PageCommentUpdateReplyInput): Promise<PageComment>;
  removeReply(input: PageCommentRemoveReplyInput): Promise<PageComment>;
  remove(input: PageCommentRemoveInput): Promise<void>;
  resolve(input: PageCommentResolveInput): Promise<PageComment>;
  reply(input: PageCommentReplyInput): Promise<PageComment>;
  markSent(input: PageCommentMarkSentInput): Promise<void>;
  capture(tabId: string): Promise<string | null>;
  removePin(tabId: string, pinId: string): Promise<void>;
  scroll(tabId: string, commentId: string): Promise<void>;
  hover(tabId: string, x: number, y: number): Promise<string | null>;
  seen(tabId: string, commentIds: string[]): Promise<void>;
  onChanged(listener: (change: { agentId: string; page: string }) => void): () => void;
}

export function browserCommentsPort(runtime: ConversationRuntime, kind: BrowserCommentPortal): BrowserCommentsPort {
  const calls = runtime.pageComments;
  const required = () => {
    if (!calls) throw new Error("Page comments are not available.");
    return calls;
  };
  return {
    kind,
    start: (tabId) => runtime.browser.startAnnotate(tabId),
    stop: (tabId) => runtime.browser.stopAnnotate({ tabId, save: false }).then(() => undefined),
    async state(tabId) {
      if (kind === "remote" && calls?.state) {
        const state: PageCommentsWireState = await calls.state(tabId);
        return {
          active: state.active,
          paused: state.paused,
          pin: state.pin,
          comments: state.comments,
          page: state.page,
          scrollX: state.scrollX,
          scrollY: state.scrollY,
          viewportWidth: state.viewportWidth,
          viewportHeight: state.viewportHeight,
        };
      }
      const state = await runtime.browser.listAnnotateState(tabId);
      return {
        active: state.active ?? true,
        paused: state.paused ?? false,
        pin: state.pins[0] ?? null,
        comments: state.comments,
        page: state.page ?? null,
        scrollX: state.scrollX ?? null,
        scrollY: state.scrollY ?? null,
        viewportWidth: state.viewportWidth ?? null,
        viewportHeight: state.viewportHeight ?? null,
      };
    },
    list: (tabId) => required().list({ tabId }),
    listAll: (input) => required().listAll(input),
    create: (tabId, pinId, text) => required().create({ tabId, pinId, text }),
    updateText: (input) => required().updateText(input),
    updateReply: (input) => required().updateReply(input),
    removeReply: (input) => required().removeReply(input),
    remove: (input) => required().remove(input),
    resolve: (input) => required().resolve(input),
    reply: (input) => required().reply(input),
    markSent: (input) => required().markSent(input),
    capture: (tabId) => runtime.browser.captureAnnotate({ tabId }),
    async removePin(tabId, pinId) {
      await runtime.browser.removeAnnotatePin({ tabId, pinId });
    },
    scroll: (tabId, commentId) => runtime.browser.scrollToAnnotateComment({ tabId, commentId }),
    hover: (tabId, x, y) => runtime.browser.hoverAnnotateComment({ tabId, x, y }),
    seen: (tabId, commentIds) => runtime.browser.clearAnnotateReplyDots({ tabId, commentIds }),
    onChanged: (listener) => calls?.onChanged(listener) ?? (() => undefined),
  };
}
