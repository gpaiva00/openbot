import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  agentAccessRank,
  type BrowserControlState,
  browserHttpSignInPrompts,
  canAdministerServer,
  PAGE_COMMENT_LIMITS,
  type PageComment,
  type TeamRole,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isBoolean, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  BROWSER_HTTP_SIGN_IN_CAPABILITY,
  BROWSER_HTTP_SIGN_IN_ROUTES,
  decodeBrowserHttpSignInAnswer,
} from "@openbot/contracts/team-protocol/browser-http-sign-in-v1";
import {
  BROWSER_PAGE_STATE_CAPABILITY,
  BROWSER_PAGE_STATE_ROUTES,
} from "@openbot/contracts/team-protocol/browser-page-state-v1";
import {
  BROWSER_PERMISSIONS_CAPABILITY,
  BROWSER_PERMISSIONS_ROUTES,
  browserPermissionRequests,
  decodeBrowserPermissionAnswer,
} from "@openbot/contracts/team-protocol/browser-permissions-v1";
import {
  BROWSER_SIGN_IN_STORAGE_CAPABILITY,
  BROWSER_SIGN_IN_STORAGE_ROUTES,
  decodeBrowserSignInStorageImport,
} from "@openbot/contracts/team-protocol/browser-sign-in-storage-v1";
import {
  BROWSER_SIGN_IN_CAPABILITY,
  BROWSER_SIGN_IN_ROUTES,
  decodeBrowserSignInImport,
} from "@openbot/contracts/team-protocol/browser-sign-in-v1";
import {
  BROWSER_TEACH_CAPABILITY,
  BROWSER_TEACH_MAX_STEPS,
  BROWSER_TEACH_ROUTES,
} from "@openbot/contracts/team-protocol/browser-teach-v1";
import {
  BROWSER_USER_CONTROL_CAPABILITY,
  BROWSER_USER_CONTROL_ROUTES,
} from "@openbot/contracts/team-protocol/browser-user-control-v1";
import {
  PAGE_COMMENTS_CAPABILITY,
  PAGE_COMMENTS_LIST_LIMIT,
  PAGE_COMMENTS_ROUTES,
  type PageCommentsWireComment,
} from "@openbot/contracts/team-protocol/page-comments-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type {
  PageCommentActor,
  PageCommentError,
  PageCommentOperations,
} from "../../backend/page-comments/page-comment-store";
import type { TeamApiBrowser, TeamApiBrowserView } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  nullableString,
  parseBrowserBounds,
  pathIdentifier,
  readJson,
  requireAgentLevel,
  stringField,
} from "./request-helpers";

export interface BrowserRouteDependencies {
  browser: TeamApiBrowser;
  browserView?: TeamApiBrowserView | undefined;
  pageComments?: PageCommentOperations | undefined;
  blockedAgentIds: () => ReadonlySet<string>;
  hiddenAgentIds?: (() => ReadonlySet<string>) | undefined;
}

export function hiddenTabTest(
  browser: Pick<TeamApiBrowser, "isPrivate" | "listTabs">,
  role: TeamRole | null | undefined,
  blockedAgentIds: () => ReadonlySet<string>,
  owners?: ReadonlyMap<string, string | null>,
): (tabId: string) => boolean {
  if (canAdministerServer(role)) return () => false;
  let blocked: ReadonlySet<string> | undefined;
  let tabOwners = owners;
  return (tabId) => {
    if (browser.isPrivate(tabId)) return true;
    blocked ??= blockedAgentIds();
    if (blocked.size === 0) return false;
    tabOwners ??= new Map(browser.listTabs().map((tab) => [tab.id, tab.ownerAgentId]));
    const owner = tabOwners.get(tabId);
    return typeof owner === "string" && blocked.has(owner);
  };
}

export function visibleControlState(
  state: BrowserControlState,
  hidden: (tabId: string) => boolean,
): BrowserControlState {
  return state.sessions.some((session) => session.tabId !== null && hidden(session.tabId))
    ? { sessions: state.sessions.filter((session) => session.tabId === null || !hidden(session.tabId)) }
    : state;
}

export async function routeBrowser(
  context: TeamApiRequestContext,
  dependencies: BrowserRouteDependencies,
): Promise<RouteOutcome> {
  const { browser, browserView, blockedAgentIds: readBlockedAgentIds, hiddenAgentIds } = dependencies;
  const { method, url, request, member, sessionId, capabilities, json, empty } = context;
  let blocked: ReadonlySet<string> | undefined;
  const blockedAgentIds = () => {
    blocked ??= readBlockedAgentIds();
    return blocked;
  };
  const hidden = hiddenTabTest(browser, member.role, blockedAgentIds);
  const tabId = (body: DynamicRecord) => {
    const id = stringField(body, "tabId");
    if (hidden(id)) throw new HttpError(404, sourceText("error.backend.browserTabNotFound"));
    return id;
  };

  if (method === "GET" && url.pathname === TEAM_API_ROUTES.browser.tabs) {
    return json(
      200,
      browser.listTabs().filter((tab) => !hidden(tab.id)),
    );
  }
  if (method === "GET" && url.pathname === TEAM_API_ROUTES.browser.display) {
    const display = browser.getDisplayState();
    const tabs = display.tabs.filter((tab) => !hidden(tab.id));
    const activeTabId = tabs.some((tab) => tab.id === display.activeTabId) ? display.activeTabId : null;
    return json(200, { tabs, activeTabId });
  }
  if (method === "GET" && url.pathname === TEAM_API_ROUTES.browser.control) {
    return json(200, visibleControlState(browser.getControlState(), hidden));
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.open) {
    const body = await readJson(request);
    const focus = body.focus ?? false;
    if (!isBoolean(focus)) throw new HttpError(400, "focus must be a boolean.");
    const ownerAgentId = nullableString(body, "ownerAgentId");
    if (ownerAgentId !== null && blockedAgentIds().has(ownerAgentId))
      throw new HttpError(404, sourceText("error.team.agentNotFound"));
    return json(
      201,
      await runCauseEffect(
        browser.open(
          stringField(body, "url", false, INPUT_LIMITS.browserUrl),
          nullableString(body, "ownerThreadId"),
          ownerAgentId,
          focus,
        ),
      ),
    );
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.activate) {
    const body = await readJson(request);
    await runCauseEffect(browser.activate(tabId(body)));
    return empty(204);
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.navigate) {
    const body = await readJson(request);
    const direction = stringField(body, "direction");
    if (direction !== "back" && direction !== "forward") {
      throw new HttpError(400, "Invalid browser navigation direction.");
    }
    await runCauseEffect(browser.navigate(tabId(body), direction));
    return empty(204);
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.load) {
    const body = await readJson(request);
    await runCauseEffect(browser.loadUrl(tabId(body), stringField(body, "url", false, INPUT_LIMITS.browserUrl)));
    return empty(204);
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.reload) {
    const body = await readJson(request);
    await runCauseEffect(browser.reload(tabId(body)));
    return empty(204);
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.close) {
    const body = await readJson(request);
    await runCauseEffect(browser.close(tabId(body)));
    return empty(204);
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.preview) {
    const body = await readJson(request);
    return json(200, await runCauseEffect(browser.capturePreview(tabId(body))));
  }
  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.visible) {
    const body = await readJson(request);
    if (!isBoolean(body.visible)) throw new HttpError(400, "visible is required.");
    await runCauseEffect(
      browser.setVisible({
        visible: body.visible,
        ...(body.bounds === undefined ? {} : { bounds: parseBrowserBounds(body.bounds) }),
      }),
    );
    return empty(204);
  }

  if (method === "POST" && Object.values(BROWSER_USER_CONTROL_ROUTES).some((path) => path === url.pathname)) {
    if (!capabilities.has(BROWSER_USER_CONTROL_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserUserControlUnsupported"));
    const body = await readJson(request);
    if (url.pathname === BROWSER_USER_CONTROL_ROUTES.take)
      await runCauseEffect(browser.takeUserControl(tabId(body), { kind: "member", memberId: member.id, sessionId }));
    if (url.pathname === BROWSER_USER_CONTROL_ROUTES.release) browser.releaseUserControl(tabId(body));
    return json(200, {
      tabIds: browser
        .listTabs()
        .filter((tab) => tab.userControl && !hidden(tab.id))
        .map((tab) => tab.id),
    });
  }

  if (method === "POST" && Object.values(BROWSER_TEACH_ROUTES).some((path) => path === url.pathname)) {
    if (!capabilities.has(BROWSER_TEACH_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserTeachUnsupported"));
    const body = await readJson(request);
    const holder = { kind: "member" as const, memberId: member.id, sessionId };
    if (url.pathname === BROWSER_TEACH_ROUTES.start) {
      await runCauseEffect(browser.startTeach(tabId(body), holder));
      return json(200, {});
    }
    if (!isBoolean(body.save)) throw new HttpError(400, "save is required.");
    return json(200, { steps: browser.stopTeach(tabId(body), holder, body.save).slice(0, BROWSER_TEACH_MAX_STEPS) });
  }

  if (method === "POST" && Object.values(PAGE_COMMENTS_ROUTES).some((path) => path === url.pathname)) {
    if (!capabilities.has(PAGE_COMMENTS_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserAnnotateUnsupported"));
    const pageComments = dependencies.pageComments;
    if (!pageComments) throw new HttpError(400, sourceText("error.backend.browserAnnotateUnsupported"));
    const body = await readJson(request);
    const holder = { kind: "member" as const, memberId: member.id, sessionId };
    const visibleAgent = (agentId: string) => {
      if (blockedAgentIds().has(agentId) || hiddenAgentIds?.().has(agentId))
        throw new HttpError(404, sourceText("error.team.agentNotFound"));
    };
    const targetForTab = () => {
      const id = tabId(body);
      const target = browser.annotatePage?.(id) ?? null;
      if (!target) throw new HttpError(404, sourceText("error.backend.browserAnnotateUnavailable"));
      visibleAgent(target.agentId);
      return { id, target };
    };
    const actorFor = (agentId: string): PageCommentActor => ({
      memberId: member.id,
      deleteAny:
        canAdministerServer(member.role) || agentAccessRank(context.agentLevel(agentId)) >= agentAccessRank("manage"),
    });
    const commentFor = async (commentId: string, showForeignDraft = false) => {
      const comment = await runComment(pageComments.get(commentId));
      if (
        blockedAgentIds().has(comment.agentId) ||
        hiddenAgentIds?.().has(comment.agentId) ||
        (!showForeignDraft && comment.state === "draft" && comment.authorMemberId !== member.id)
      )
        throw new HttpError(404, sourceText("error.backend.pageCommentMissing"));
      requireAgentLevel(context, comment.agentId, "chat");
      return comment;
    };
    const runComment = async <A>(effect: Effect.Effect<A, PageCommentError>): Promise<A> => {
      const result = await Effect.runPromise(Effect.result(effect));
      if (Result.isFailure(result)) return commentError(result.failure);
      return result.success;
    };
    const commentError = (error: unknown): never => {
      if (isDynamicRecord(error)) {
        const code = error.code;
        const message = error.message;
        if (!isString(message)) throw error;
        if (code === "missing") throw new HttpError(404, message);
        if (code === "refused") throw new HttpError(403, message);
        if (code === "limit") throw new HttpError(409, message);
      }
      throw error;
    };
    if (url.pathname === PAGE_COMMENTS_ROUTES.listAll) {
      const agentId = stringField(body, "agentId");
      visibleAgent(agentId);
      requireAgentLevel(context, agentId, "view");
      if (!isBoolean(body.includeResolved)) throw new HttpError(400, "includeResolved is required.");
      try {
        const result = await runComment(pageComments.listAll(agentId, body.includeResolved, { memberId: member.id }));
        const bounded = boundPageComments(result.comments);
        return json(200, {
          comments: bounded.comments.map((comment) => toWireComment(comment, member.id)),
          truncated: result.truncated || bounded.more,
        });
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.update || url.pathname === PAGE_COMMENTS_ROUTES.remove) {
      const commentId = stringField(body, "commentId");
      const comment = await commentFor(commentId, url.pathname === PAGE_COMMENTS_ROUTES.update);
      const actor = actorFor(comment.agentId);
      try {
        if (url.pathname === PAGE_COMMENTS_ROUTES.update) {
          const text = stringField(body, "text");
          return json(200, toWireComment(await runComment(pageComments.updateText(commentId, text, actor)), member.id));
        }
        await runComment(pageComments.remove(commentId, actor));
        return json(200, {});
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.replyUpdate || url.pathname === PAGE_COMMENTS_ROUTES.replyRemove) {
      const commentId = stringField(body, "commentId");
      const replyId = stringField(body, "replyId");
      const comment = await commentFor(commentId, url.pathname === PAGE_COMMENTS_ROUTES.replyUpdate);
      try {
        if (url.pathname === PAGE_COMMENTS_ROUTES.replyUpdate) {
          const text = stringField(body, "text");
          return json(
            200,
            toWireComment(
              await runComment(pageComments.updateReply(commentId, replyId, text, actorFor(comment.agentId))),
              member.id,
            ),
          );
        }
        return json(
          200,
          toWireComment(
            await runComment(pageComments.removeReply(commentId, replyId, actorFor(comment.agentId))),
            member.id,
          ),
        );
      } catch (error) {
        return commentError(error);
      }
    }
    let tabTarget: { id: string; target: { agentId: string; page: string } } | null = null;
    const tab = () => (tabTarget ??= targetForTab());
    const tabFor = (level: "view" | "chat") => {
      const value = tab();
      requireAgentLevel(context, value.target.agentId, level);
      return value;
    };
    if (url.pathname === PAGE_COMMENTS_ROUTES.start) {
      await runCauseEffect(browser.startAnnotate(tabFor("chat").id, holder));
      return json(200, {});
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.stop) {
      await runCauseEffect(browser.stopAnnotate(tabFor("view").id, holder, false));
      return json(200, {});
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.state) {
      const target = tabFor("view");
      const state = browser.pageCommentState
        ? await runCauseEffect(browser.pageCommentState(target.id, holder))
        : {
            active: false,
            paused: false,
            pin: null,
            comments: [],
            page: null,
            scrollX: 0,
            scrollY: 0,
            viewportWidth: 0,
            viewportHeight: 0,
          };
      return json(200, state);
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.list) {
      const target = tabFor("view");
      try {
        const comments = await runComment(
          pageComments.list(target.target.agentId, target.target.page, { memberId: member.id }),
        );
        const bounded = boundPageComments(comments);
        return json(200, {
          comments: bounded.comments.map((comment) => toWireComment(comment, member.id)),
          more: bounded.more,
        });
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.create) {
      const pinId = stringField(body, "pinId");
      const pin = browser.annotatePin?.(tabFor("chat").id, pinId, holder) ?? null;
      if (!pin) throw new HttpError(404, sourceText("error.backend.browserAnnotateUnavailable"));
      const authorName = pageCommentAuthorName(member);
      try {
        const comment = await runComment(
          pageComments.create({ ...pin, authorMemberId: member.id, authorName }, stringField(body, "text")),
        );
        browser.removeAnnotatePin(tabFor("chat").id, pinId, holder);
        return json(200, toWireComment(comment, member.id));
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.resolve) {
      const commentId = stringField(body, "commentId");
      await commentFor(commentId);
      if (!isBoolean(body.resolved)) throw new HttpError(400, "resolved is required.");
      try {
        return json(200, toWireComment(await runComment(pageComments.resolve(commentId, body.resolved)), member.id));
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.reply) {
      const commentId = stringField(body, "commentId");
      await commentFor(commentId);
      const authorName = pageCommentAuthorName(member);
      try {
        return json(
          200,
          toWireComment(
            await runComment(
              pageComments.addReply(commentId, "user", stringField(body, "text"), {
                memberId: member.id,
                name: authorName,
              }),
            ),
            member.id,
          ),
        );
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.markSent) {
      const commentIds = Array.isArray(body.commentIds) ? body.commentIds.filter(isString) : [];
      try {
        const comments = await Promise.all(commentIds.map((commentId) => commentFor(commentId)));
        const [first] = comments;
        if (!first || comments.some((comment) => comment.agentId !== first.agentId))
          throw new HttpError(400, "The comments belong to different agents.");
        await runComment(
          pageComments.markSent(first.agentId, commentIds, stringField(body, "messageId"), { memberId: member.id }),
        );
        return json(200, {});
      } catch (error) {
        return commentError(error);
      }
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.capture) {
      return json(200, {
        image: await Effect.runPromise(browser.captureAnnotate?.(tabFor("view").id, holder) ?? Effect.succeed(null)),
      });
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.pinRemove) {
      browser.removeAnnotatePin(tabFor("view").id, stringField(body, "pinId"), holder);
      return json(200, {});
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.scroll) {
      browser.scrollToComment?.(tabFor("view").id, stringField(body, "commentId"), holder);
      return json(200, {});
    }
    if (url.pathname === PAGE_COMMENTS_ROUTES.hover) {
      const x = body.x;
      const y = body.y;
      if (typeof x !== "number" || typeof y !== "number") throw new HttpError(400, "Invalid hover point.");
      return json(200, {
        commentId: await Effect.runPromise(
          browser.hoverPageComment?.(tabFor("view").id, holder, x, y) ?? Effect.succeed(null),
        ),
      });
    }
    const seen = Array.isArray(body.commentIds) ? body.commentIds.filter(isString) : [];
    for (const tab of browser.listTabs()) browser.markPageCommentsSeen?.(tab.id, holder, seen);
    return json(200, {});
  }

  if (method === "POST" && Object.values(BROWSER_PAGE_STATE_ROUTES).some((path) => path === url.pathname)) {
    if (!capabilities.has(BROWSER_PAGE_STATE_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserStopUnsupported"));
    const body = await readJson(request);
    if (url.pathname === BROWSER_PAGE_STATE_ROUTES.stop) await runCauseEffect(browser.stop(tabId(body)));
    return json(200, {
      tabs: browser
        .listTabs()
        .filter((tab) => !hidden(tab.id))
        .map((tab) => ({ tabId: tab.id, canGoBack: tab.canGoBack === true, canGoForward: tab.canGoForward === true })),
    });
  }

  if (method === "POST" && Object.values(BROWSER_PERMISSIONS_ROUTES).some((path) => path === url.pathname)) {
    if (!capabilities.has(BROWSER_PERMISSIONS_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserPermissionsUnsupported"));
    const body = await readJson(request);
    if (url.pathname === BROWSER_PERMISSIONS_ROUTES.answer) {
      const answer = decodeBrowserPermissionAnswer({ ...body, tabId: tabId(body) });
      if (answer.allow && !answer.location)
        throw new HttpError(400, sourceText("error.backend.browserLocationRequired"));
      await runCauseEffect(browser.answerPermission(answer));
    }
    return json(200, {
      requests: browserPermissionRequests(browser.listTabs().filter((tab) => !hidden(tab.id))),
    });
  }

  if (method === "POST" && Object.values(BROWSER_HTTP_SIGN_IN_ROUTES).some((path) => path === url.pathname)) {
    if (!capabilities.has(BROWSER_HTTP_SIGN_IN_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserHttpSignInUnsupported"));
    const body = await readJson(request);
    if (url.pathname === BROWSER_HTTP_SIGN_IN_ROUTES.answer) {
      const id = tabId(body);
      let answer: ReturnType<typeof decodeBrowserHttpSignInAnswer>;
      try {
        answer = decodeBrowserHttpSignInAnswer({ ...body, tabId: id });
      } catch {
        throw new HttpError(400, "Invalid browser HTTP sign-in answer.");
      }
      await runCauseEffect(browser.answerHttpSignIn(answer));
    }
    return json(200, { tabs: browserHttpSignInPrompts(browser.listTabs().filter((tab) => !hidden(tab.id))) });
  }

  if (method === "POST" && url.pathname === BROWSER_SIGN_IN_ROUTES.import) {
    if (!capabilities.has(BROWSER_SIGN_IN_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserSignInUnsupported"));
    const body = await readJson(request);
    const signIn = decodeBrowserSignInImport({ ...body, tabId: tabId(body) });
    const result = await runCauseEffect(browser.importSignIn(signIn.tabId, signIn.cookies));
    return json(200, { cookies: result.cookies });
  }
  if (method === "POST" && url.pathname === BROWSER_SIGN_IN_STORAGE_ROUTES.import) {
    if (!capabilities.has(BROWSER_SIGN_IN_STORAGE_CAPABILITY))
      throw new HttpError(400, sourceText("error.backend.browserSignInUnsupported"));
    const body = await readJson(request);
    const signIn = decodeBrowserSignInStorageImport({ ...body, tabId: tabId(body) });
    return json(200, await runCauseEffect(browser.importSignIn(signIn.tabId, signIn.cookies, signIn.storage)));
  }

  if (method === "POST" && url.pathname === TEAM_API_ROUTES.browser.viewSessions) {
    if (!browserView) throw new HttpError(404, sourceText("error.team.browserViewUnavailable"));
    const body = await readJson(request);
    return json(
      201,
      browserView.createSession({
        memberId: member.id,
        teamSessionId: sessionId,
        tabId: tabId(body),
      }),
    );
  }
  const viewSessionMatch = /^\/v1\/browser\/view\/sessions\/([^/]+)$/u.exec(url.pathname);
  if (method === "DELETE" && viewSessionMatch) {
    if (!browserView) throw new HttpError(404, sourceText("error.team.browserViewUnavailable"));
    if (
      !(await runCauseEffect(
        browserView.closeMemberSession(pathIdentifier(viewSessionMatch[1], "sessionId"), member.id),
      ))
    ) {
      throw new HttpError(404, sourceText("error.team.browserSessionNotFound"));
    }
    return empty(204);
  }

  return "unmatched";
}

function boundPageComments(comments: PageComment[]): { comments: PageComment[]; more: boolean } {
  const bounded = comments.slice(0, PAGE_COMMENTS_LIST_LIMIT);
  let more = comments.length > PAGE_COMMENTS_LIST_LIMIT;
  const base = bounded.map((comment) => ({ comment, size: JSON.stringify({ ...comment, replies: [] }).length }));
  const replies = bounded.flatMap((comment) =>
    comment.replies.map((reply) => ({ comment, reply, size: JSON.stringify(reply).length + 1 })),
  );
  let total = base.reduce((sum, entry) => sum + entry.size, 0) + replies.reduce((sum, entry) => sum + entry.size, 0);
  if (total <= 1_600_000) return { comments: bounded, more };
  replies.sort((left, right) => left.reply.createdAt.localeCompare(right.reply.createdAt));
  for (const entry of replies) {
    if (total <= 1_600_000) break;
    if (!entry.comment.replies.some((reply) => reply.id === entry.reply.id)) continue;
    entry.comment.replies = entry.comment.replies.filter((reply) => reply.id !== entry.reply.id);
    total -= entry.size;
    more = true;
  }
  return { comments: bounded, more };
}

function pageCommentAuthorName(member: { name?: string | null; username?: string | null }): string | null {
  const name = member.name?.trim();
  if (name && !name.includes("@")) return boundWireText(name, PAGE_COMMENT_LIMITS.authorName);
  const username = member.username?.trim();
  return username && !username.includes("@") ? boundWireText(username, PAGE_COMMENT_LIMITS.authorName) : null;
}

function boundWireText(value: string | null, limit: number): string | null {
  if (value === null || value.length <= limit) return value;
  let end = limit;
  const last = value.charCodeAt(end - 1);
  const next = value.charCodeAt(end);
  if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end -= 1;
  return value.slice(0, end);
}

function toWireComment(comment: PageComment, memberId: string | null): PageCommentsWireComment {
  const bounded = (value: string | null, limit: number) => boundWireText(value, limit);
  return {
    id: comment.id,
    agentId: comment.agentId,
    page: bounded(comment.page, PAGE_COMMENT_LIMITS.page) ?? "",
    x: Math.max(0, comment.x),
    y: Math.max(0, comment.y),
    role: bounded(comment.role, PAGE_COMMENT_LIMITS.target),
    name: bounded(comment.name, PAGE_COMMENT_LIMITS.target),
    text: bounded(comment.text, PAGE_COMMENT_LIMITS.text) ?? "",
    state: comment.state,
    messageId: comment.messageId,
    authorMemberId: comment.authorMemberId,
    authorName: bounded(comment.authorName, PAGE_COMMENT_LIMITS.authorName),
    own: memberId !== null && comment.authorMemberId === memberId,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    editedAt: comment.editedAt,
    replies: comment.replies.map((reply) => ({
      id: reply.id,
      commentId: reply.commentId,
      author: reply.author,
      authorMemberId: reply.authorMemberId,
      authorName: bounded(reply.authorName, PAGE_COMMENT_LIMITS.authorName),
      own: memberId !== null && reply.authorMemberId === memberId,
      text: bounded(reply.text, PAGE_COMMENT_LIMITS.reply) ?? "",
      createdAt: reply.createdAt,
      editedAt: reply.editedAt,
    })),
  };
}
