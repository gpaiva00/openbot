import { CHANNEL_CHATS_CAPABILITY } from "@openbot/contracts/ipc";
import { MESSAGE_DELETE_CAPABILITY } from "@openbot/contracts/team-protocol/message-delete-v1";
import { MESSAGE_PINS_CAPABILITY } from "@openbot/contracts/team-protocol/message-pins-v1";
import type { WebRuntimeFactory } from "../features/web-client/web-client-context";
import type { WebRuntimeEvents, WebWorkspaceRuntime } from "../features/web-client/web-runtime";
import { createMockOpenBot, type MockOpenBotControls } from "./mock-openbot";

export const createMockWebRuntime: WebRuntimeFactory = (_accountId, events) =>
  mockWebRuntimeFor(createMockOpenBot(), events);

export function mockWebRuntimeFor(mock: MockOpenBotControls, events: WebRuntimeEvents): WebWorkspaceRuntime {
  const agent = mock.api.agent;
  const host = {
    hostId: "preview-host",
    name: "Preview computer",
    logoKey: null,
    devicePublicKey: "preview-key",
    membershipId: "preview-member",
    role: "owner" as const,
  };
  let removed = false;
  let annotateTabId: string | null = null;
  const pageCommentListeners = new Set<(change: { agentId: string; page: string }) => void>();
  const unsubscribe = agent.onEvent((event) => events.event(host.hostId, event));
  const stopPageComments = mock.api.pageComments.onChanged((change) => {
    for (const listener of pageCommentListeners) listener(change);
  });
  return {
    browser: mock.api.browser,
    browserTabs: () => mock.api.browser.listTabs(),
    openBrowserTab: (input) => mock.api.browser.open(input),
    navigateBrowserTab: (input) => mock.api.browser.navigate(input),
    reloadBrowserTab: (tabId) => mock.api.browser.reload(tabId),
    stopBrowserTab: (tabId) => mock.api.browser.stop(tabId),
    answerBrowserHttpSignIn: (input) => mock.api.browser.answerHttpSignIn(input),
    closeBrowserTab: (tabId) => mock.api.browser.close(tabId),
    takeBrowserControl: (tabId) => mock.api.browser.takeControl(tabId),
    releaseBrowserControl: (tabId) => mock.api.browser.releaseControl(tabId),
    startBrowserTeach: (tabId) => mock.api.browser.startTeach(tabId),
    stopBrowserTeach: (input) => mock.api.browser.stopTeach(input),
    startBrowserAnnotate: async (tabId) => {
      annotateTabId = tabId;
      await mock.api.browser.startAnnotate(tabId);
    },
    removeBrowserAnnotatePin: (input) => mock.api.browser.removeAnnotatePin(input),
    stopBrowserAnnotate: async (input) => {
      if (annotateTabId === input.tabId) annotateTabId = null;
      return mock.api.browser.stopAnnotate(input);
    },
    captureBrowserAnnotate: (tabId) => mock.api.browser.captureAnnotate({ tabId }),
    hoverBrowserAnnotate: async () => null,
    seenBrowserAnnotateComment: async () => undefined,
    scrollBrowserAnnotateComment: async () => undefined,
    pageComments: {
      state: async (tabId) => {
        const annotate = await mock.api.browser.listAnnotateState(tabId);
        const comments = await mock.api.pageComments.list({ tabId });
        const tab = (await mock.api.browser.listTabs()).find((entry) => entry.id === tabId);
        return {
          active: annotateTabId === tabId,
          paused: false,
          pin: annotateTabId === tabId ? (annotate.pins[0] ?? null) : null,
          comments: comments.map((comment) => ({ id: comment.id, x: comment.x, y: comment.y })),
          page: tab?.url ?? null,
          scrollX: 0,
          scrollY: 0,
          viewportWidth: 1_200,
          viewportHeight: 800,
        };
      },
      onChanged: (listener) => {
        pageCommentListeners.add(listener);
        return () => {
          pageCommentListeners.delete(listener);
        };
      },
      create: async (input) => {
        const comment = await mock.api.pageComments.create(input);
        await mock.api.browser.removeAnnotatePin({ tabId: input.tabId, pinId: input.pinId });
        return comment;
      },
      list: () => mock.api.pageComments.list({ tabId: "preview" }),
      listAll: (input) => mock.api.pageComments.listAll(input),
      updateText: (input) => mock.api.pageComments.updateText(input),
      updateReply: (input) => mock.api.pageComments.updateReply(input),
      removeReply: (input) => mock.api.pageComments.removeReply(input),
      remove: (input) => mock.api.pageComments.remove(input),
      resolve: (input) => mock.api.pageComments.resolve(input),
      reply: (input) => mock.api.pageComments.reply(input),
      markSent: (input) => mock.api.pageComments.markSent(input),
    },
    getSidebarLayout: () => agent.getSidebarLayout(),
    mutateSidebarLayout: (action) => agent.mutateSidebarLayout(action),
    channels: agent,
    currentMemberId: async () => "preview",
    respondToTakeover: (input) => agent.respondToBrowserTakeover(input),
    listHosts: async () => (removed ? [] : [host]),
    removeOwnedHost: async () => {
      removed = true;
    },
    leaveHost: async () => {
      throw new Error("Leaving a host needs a connected account.");
    },
    previewInvite: async () => {
      throw new Error("No invitation in this fixture.");
    },
    acceptInvite: async () => {
      throw new Error("Invitation acceptance needs a connected account.");
    },
    connect: async () => {
      events.connection({ hostId: host.hostId, state: "online", message: null });
      return [
        "conversation-pagination",
        "agent-create-model",
        "agent-duplication",
        "sidebar-layout",
        CHANNEL_CHATS_CAPABILITY,
        MESSAGE_DELETE_CAPABILITY,
        MESSAGE_PINS_CAPABILITY,
      ];
    },
    disconnect: async () => {
      events.connection({ hostId: host.hostId, state: "offline", message: null });
    },
    listAgents: () => agent.listAgents(),
    conversation: (agentId, before) =>
      agent.readConversationPage({
        agentId,
        limit: 50,
        anchor: before ? { type: "before", cursor: before } : { type: "latest" },
      }),
    conversationAround: (agentId, messageId, limit = 50) =>
      agent.readConversationPage({ agentId, limit, anchor: { type: "around", messageId } }),
    markRead: (agentId, throughMessageId) => agent.markConversationRead({ agentId, throughMessageId }),
    markUnreadFrom: (agentId, fromMessageId) => agent.markConversationUnread({ agentId, fromMessageId }),
    conversationReads: () => agent.listConversationReads(),
    deleteMessage: (input) =>
      input.kind === "agent"
        ? agent.deleteConversationMessage({ agentId: input.agentId, messageId: input.messageId })
        : agent.deleteChannelMessage({ channelId: input.channelId, messageId: input.messageId }),
    listPinnedMessages: (agentId) => agent.listPinnedMessages(agentId),
    setMessagePinned: (input) => agent.setMessagePinned(input),
    focusUse: async () => undefined,
    send: async (agentId, text, attachmentDraftIds, replyToMessageId, clientMessageId) => {
      const receipt = await agent.sendMessage({
        agentId,
        text,
        attachmentDraftIds,
        ...(replyToMessageId ? { replyToMessageId } : {}),
        ...(clientMessageId ? { clientMessageId } : {}),
      });
      return receipt.deliveries[0]?.id ?? receipt.messageId;
    },
    stop: (agentId, turnId) => agent.interrupt({ agentId, turnId }),
    setTyping: () => {},
    setWorkflowSpot: () => {},
    queue: (agentId) => agent.listQueue(agentId),
    activeQueues: async (agentIds) => (await agent.listActiveQueues(agentIds)) ?? { queues: [], omitted: agentIds },
    editQueue: (input) => agent.editQueuedMessage(input),
    cancelQueued: (input) => agent.cancelQueuedMessage(input),
    steerQueued: (input) => agent.steerQueuedMessage(input),
    updateQueued: (input) => agent.updateQueuedMessage(input),
    reorderQueue: (input) => agent.reorderQueue(input),
    approve: (input) => agent.respondToApproval(input),
    answer: (input) => agent.respondToPrompt(input),
    upload: async () => {
      throw new Error("File uploads need a connected host.");
    },
    cancelUpload: async () => {},
    discard: (id) => agent.discardDraftAttachment(id),
    download: async () => ({ name: "preview.txt", mimeType: "text/plain", base64: btoa("OpenBot file preview") }),
    downloadPreview: async () => ({
      name: "preview.txt",
      mimeType: "text/plain",
      base64: btoa("OpenBot file preview"),
    }),
    sharedFile: async () => ({ name: "preview.txt", mimeType: "text/plain", base64: btoa("OpenBot file preview") }),
    workspaceFile: async () => ({ name: "preview.txt", mimeType: "text/plain", base64: btoa("OpenBot file preview") }),
    workspaceDirectory: (agentId, path) => agent.listWorkspaceDirectory({ agentId, path }),
    react: (input) => agent.setMessageReaction(input),
    setAvatar: async (agentId, image) => {
      await agent.setAvatar({ agentId, image });
    },
    agentAvatar: async (_agentId, avatarUrl) => avatarUrl,
    models: () => agent.listModels(),
    status: () => agent.getStatus(),
    accountUsage: () => agent.getUsage(),
    createAgent: (input) => agent.createAgent(input),
    duplicateAgent: (agentId) => agent.duplicateAgent(agentId),
    updateAgent: async (input) => {
      await agent.updateAgent(input);
    },
    deleteAgent: (agentId) => agent.deleteAgent(agentId),
    search: (agentId, query, cursor) =>
      agent.searchConversationMessages({
        query,
        ...(agentId === undefined ? {} : { agentId }),
        ...(cursor === undefined ? {} : { cursor }),
        limit: 50,
      }),
    dispose: async () => {
      unsubscribe();
      stopPageComments();
      pageCommentListeners.clear();
      mock.dispose();
    },
  };
}
