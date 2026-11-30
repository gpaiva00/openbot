import type { AgentDockVoice, AgentDockVoiceTarget } from "@openbot/ui/features/agent-dock/AgentDock";
import { appendVoiceTranscript } from "@openbot/ui/voice-recording";
import { EMPTY_DRAFT } from "../conversation/composer-draft";
import { composerDraftKey } from "../conversation/conversation-keys";
import { createVoiceController } from "../voice/create-voice-controller";

export function createAgentDockVoice(serverId: () => string): AgentDockVoice {
  let current: AgentDockVoiceTarget | undefined;
  const target = () => current;
  const seatKey = () => target()?.seatKey ?? "";
  const controller = createVoiceController({
    agentId: () => target()?.seatKey,
    serverId,
    draftKey: () => composerDraftKey({ agentId: seatKey(), serverId: serverId() }),
    draft: () => target()?.draft() ?? "",
    setDraft: (text) => target()?.setDraft(text),
    showError: (message) => {
      if (message) target()?.showError(message);
    },
    viewIsMounted: () => true,
    setComposerFocusRequest: () => target()?.focus(),
    submit: async (override) => {
      const chat = target();
      if (!chat) return false;
      const text = override?.text ?? chat.draft();
      chat.setDraft(text);
      chat.send(text);
      return true;
    },
    restoreTranscript: (text) => {
      const chat = target();
      if (chat) chat.setDraft(appendVoiceTranscript(chat.draft(), text));
    },
  });
  return {
    get phase() {
      return controller.phase();
    },
    get seatKey() {
      return controller.phase() === "idle" ? null : (target()?.seatKey ?? null);
    },
    get levels() {
      return controller.levels();
    },
    get elapsedSeconds() {
      return controller.elapsedSeconds();
    },
    get liveText() {
      return controller.liveText();
    },
    get modelProgress() {
      return controller.modelProgress();
    },
    onStart(next) {
      if (controller.phase() !== "idle") return;
      current = next;
      void controller.store.startVoiceRecording();
    },
    onCancel: controller.store.cancelVoiceRecording,
    onFinish: controller.store.stopVoiceRecording,
    onSend() {
      if (controller.phase() !== "recording") return;
      controller.resources.voiceSubmitRequest = {
        agentId: seatKey(),
        serverId: serverId(),
        draft: { ...EMPTY_DRAFT, text: target()?.draft() ?? "" },
        queuedEdit: undefined,
      };
      controller.store.stopVoiceRecording();
    },
  };
}
