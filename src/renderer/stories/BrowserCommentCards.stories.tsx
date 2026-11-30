import type { PageComment } from "@openbot/contracts/ipc";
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
  createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  updatedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  replies: [],
};

const answered: PageComment = {
  ...comment,
  replies: [
    {
      id: "reply-1",
      commentId: comment.id,
      author: "agent",
      text: "I changed the label and added the pending state.",
      createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
    },
    {
      id: "reply-2",
      commentId: comment.id,
      author: "user",
      text: "Yes, that is what I mean.",
      createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
    },
  ],
};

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
      maxHeight={420}
      reply={reply()}
      editing={false}
      editText={props.value.text}
      sendToAgent
      onReplyText={setReply}
      onReply={fn()}
      onSendToAgent={fn()}
      onSend={fn()}
      onEditStart={fn()}
      onEditText={fn()}
      onEditSave={fn()}
      onEditCancel={fn()}
      onResolve={fn()}
      onRemove={fn()}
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
      label="button “Start comments”"
      text=""
      agentName="Chief"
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
      label="paragraph “Show the count of open comments”"
      text="Put the count next to the time."
      agentName="Chief"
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
      label="button “Start comments”"
      text=""
      agentName="Chief"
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
      label="button “Start comments”"
      text="Make the state clear."
      agentName="Chief"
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
      label="button “Start comments”"
      text="Make the state clear."
      agentName="Chief"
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
      label="button “Start comments”"
      text=""
      agentName="Chief"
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
  render: () => <BrowserCommentPreviewCard comment={answered} number={1} maxHeight={420} />,
};

export const List: Story = {
  render: () => (
    <BrowserCommentListCard
      rows={[
        {
          id: "comment-1",
          number: 1,
          text: comment.text,
          state: "draft",
          replies: 0,
          onPage: true,
          answered: false,
          hasNewReply: false,
        },
        {
          id: "comment-2",
          number: 2,
          text: "Make the heading shorter.",
          state: "sent",
          replies: 2,
          onPage: true,
          answered: true,
          hasNewReply: true,
        },
        {
          id: "comment-3",
          number: 3,
          text: "Remove the old note.",
          state: "resolved",
          replies: 0,
          onPage: false,
          answered: false,
          hasNewReply: false,
        },
      ]}
      agentName="Chief"
      draftCount={1}
      maxHeight={420}
      onSelect={fn()}
      onSendDrafts={fn()}
    />
  ),
};
