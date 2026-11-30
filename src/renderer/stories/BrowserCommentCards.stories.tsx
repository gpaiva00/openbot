import type { BrowserCommentListRow, PageComment } from "@openbot/contracts/ipc";
import {
  BrowserCommentComposeCard,
  type BrowserCommentDictation,
  BrowserCommentListCard,
  BrowserCommentPreviewCard,
  BrowserCommentThreadCard,
} from "@openbot/ui/features/browser/BrowserCommentCard";
import { createSignal } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

const author = { name: "Ada", avatar: { seed: "ada", hue: null, color: null } };

const comment: PageComment = {
  id: "comment-1",
  agentId: "chief",
  page: "https://openbot.run/docs",
  x: 320,
  y: 180,
  role: "button",
  name: "Start comments",
  anchor: JSON.stringify({ selector: "body > main:nth-of-type(1) > button:nth-of-type(2)", fx: 0.5, fy: 0.5 }),
  text: "Make this button state clear before the person presses it.",
  state: "draft",
  messageId: null,
  authorMemberId: null,
  authorName: null,
  createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  updatedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  editedAt: null,
  replies: [],
};

const answered: PageComment = {
  ...comment,
  state: "sent",
  messageId: "message-1",
  editedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
  replies: [
    {
      id: "reply-1",
      commentId: comment.id,
      author: "agent",
      authorMemberId: null,
      authorName: null,
      text: "I changed the label and added the pending state.",
      createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
      editedAt: null,
    },
    {
      id: "reply-2",
      commentId: comment.id,
      author: "user",
      authorMemberId: null,
      authorName: null,
      text: "Yes, that is what I mean.",
      createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      editedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
    },
  ],
};

const rows: BrowserCommentListRow[] = [
  {
    id: "comment-1",
    number: 1,
    page: comment.page,
    text: comment.text,
    state: "draft",
    replies: 0,
    createdAt: comment.createdAt,
    onPage: true,
    answered: false,
    hasNewReply: false,
  },
  {
    id: "comment-2",
    number: 2,
    page: comment.page,
    text: "Make the heading shorter.",
    state: "sent",
    replies: 2,
    createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
    onPage: true,
    answered: true,
    hasNewReply: true,
  },
  {
    id: "comment-3",
    number: 1,
    page: "https://openbot.run/pricing",
    text: "Remove the old note.",
    state: "resolved",
    replies: 0,
    createdAt: new Date(Date.now() - 40 * 60_000).toISOString(),
    onPage: false,
    answered: false,
    hasNewReply: false,
  },
];

function dictation(
  phase: BrowserCommentDictation["phase"],
  extra: Partial<BrowserCommentDictation> = {},
): BrowserCommentDictation {
  return {
    phase,
    elapsedSeconds: 0,
    modelProgress: null,
    blocked: false,
    onStart: fn(),
    onCancel: fn(),
    onFinish: fn(),
    ...extra,
  };
}

function ThreadCard(props: {
  value: PageComment;
  voice?: BrowserCommentDictation | undefined;
  voiceError?: string | null | undefined;
}) {
  const [reply, setReply] = createSignal("");
  return (
    <BrowserCommentThreadCard
      comment={props.value}
      number={1}
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      reply={reply()}
      sendToAgent
      onReplyText={setReply}
      onReply={fn()}
      onSendToAgent={fn()}
      onEditComment={fn()}
      onEditReply={fn()}
      onRemoveComment={fn()}
      onRemoveReply={fn()}
      onResolve={fn()}
      onClose={fn()}
      voice={props.voice}
      voiceError={props.voiceError}
    />
  );
}

const meta = {
  title: "Conversation/BrowserCommentCards",
  parameters: { layout: "centered" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Compose: Story = {
  render: () => (
    <BrowserCommentComposeCard
      label="Summary › button “Start comments”"
      text=""
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      sendToAgent
      onText={fn()}
      onSendToAgent={fn()}
      onSubmit={fn()}
      onCancel={fn()}
      onClose={fn()}
    />
  ),
};

export const ComposeWithText: Story = {
  render: () => (
    <BrowserCommentComposeCard
      label="Summary › paragraph “Show the count of open comments”"
      text="Put the count next to the time."
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      sendToAgent={false}
      onText={fn()}
      onSendToAgent={fn()}
      onSubmit={fn()}
      onCancel={fn()}
      onClose={fn()}
    />
  ),
};

export const ComposeVoiceIdle: Story = {
  render: () => (
    <BrowserCommentComposeCard
      label="Summary › button “Start comments”"
      text=""
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      sendToAgent
      voice={dictation("idle")}
      onText={fn()}
      onSendToAgent={fn()}
      onSubmit={fn()}
      onCancel={fn()}
      onClose={fn()}
    />
  ),
};

export const ComposeVoiceRecording: Story = {
  render: () => (
    <BrowserCommentComposeCard
      label="Summary › button “Start comments”"
      text="Make the state clear."
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      sendToAgent
      voice={dictation("recording", { elapsedSeconds: 12 })}
      onText={fn()}
      onSendToAgent={fn()}
      onSubmit={fn()}
      onCancel={fn()}
      onClose={fn()}
    />
  ),
};

export const ComposeVoiceTranscribing: Story = {
  render: () => (
    <BrowserCommentComposeCard
      label="Summary › button “Start comments”"
      text="Make the state clear."
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      sendToAgent
      voice={dictation("transcribing")}
      onText={fn()}
      onSendToAgent={fn()}
      onSubmit={fn()}
      onCancel={fn()}
      onClose={fn()}
    />
  ),
};

export const ComposeVoiceError: Story = {
  render: () => (
    <BrowserCommentComposeCard
      label="Summary › button “Start comments”"
      text=""
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
      sendToAgent
      voice={dictation("idle")}
      voiceError="No microphone is available."
      onText={fn()}
      onSendToAgent={fn()}
      onSubmit={fn()}
      onCancel={fn()}
      onClose={fn()}
    />
  ),
};

export const Thread: Story = { render: () => <ThreadCard value={comment} /> };

export const ThreadRecording: Story = {
  render: () => <ThreadCard value={comment} voice={dictation("recording", { elapsedSeconds: 8 })} />,
};

export const ThreadWithReplies: Story = { render: () => <ThreadCard value={answered} /> };

export const Preview: Story = {
  render: () => (
    <BrowserCommentPreviewCard
      comment={answered}
      number={1}
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      maxHeight={420}
    />
  ),
};

export const ListThisPage: Story = {
  render: () => (
    <BrowserCommentListCard
      rows={rows}
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      selectedId="comment-2"
      scope="page"
      includeResolved={false}
      truncated={false}
      maxHeight={420}
      onFilter={fn()}
      onSelect={fn()}
      onResolve={fn()}
      onEdit={fn()}
      onRemove={fn()}
      onSendDrafts={fn()}
      onClose={fn()}
    />
  ),
};

export const ListAllPages: Story = {
  render: () => (
    <BrowserCommentListCard
      rows={rows}
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      selectedId={null}
      scope="all"
      includeResolved
      truncated
      maxHeight={420}
      onFilter={fn()}
      onSelect={fn()}
      onResolve={fn()}
      onEdit={fn()}
      onRemove={fn()}
      onSendDrafts={fn()}
      onClose={fn()}
    />
  ),
};

export const ListEmpty: Story = {
  render: () => (
    <BrowserCommentListCard
      rows={[]}
      agentName="Chief"
      agentAvatar={{ seed: "chief", hue: null, color: null }}
      author={author}
      accent="#2563eb"
      selectedId={null}
      scope="page"
      includeResolved={false}
      truncated={false}
      maxHeight={420}
      onFilter={fn()}
      onSelect={fn()}
      onResolve={fn()}
      onEdit={fn()}
      onRemove={fn()}
      onSendDrafts={fn()}
      onClose={fn()}
    />
  ),
};
