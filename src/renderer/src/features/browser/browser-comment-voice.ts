import type { VoicePhase } from "@openbot/ui/features/conversation/VoiceRecordingMorph";
import { createSignal } from "solid-js";
import { composerDraftKey } from "../conversation/conversation-keys";
import { createVoiceController } from "../voice/create-voice-controller";

export interface BrowserCommentVoiceTarget {
  key: string;
  draft: () => string;
  setDraft: (text: string) => void;
  showError: (message: string | null) => void;
}

export interface BrowserCommentVoice {
  phase: VoicePhase;
  targetKey: string | null;
  elapsedSeconds: number;
  liveText: string;
  modelProgress: number | null;
  onStart: (target: BrowserCommentVoiceTarget) => void;
  onCancel: () => void;
  onFinish: () => void;
}

export function createBrowserCommentVoice(): BrowserCommentVoice {
  const [targetKey, setTargetKey] = createSignal<string | null>(null);
  const targets = new Map<string, BrowserCommentVoiceTarget>();
  let current: BrowserCommentVoiceTarget | undefined;
  const controller = createVoiceController({
    agentId: () => current?.key,
    serverId: () => "local",
    draftKey: () => composerDraftKey({ agentId: current?.key ?? "", serverId: "local" }),
    draft: () => current?.draft() ?? "",
    setDraft: (text) => {
      for (const target of targets.values()) if (target.key === current?.key) target.setDraft(text);
    },
    showError: (message) => current?.showError(message),
    viewIsMounted: () => current !== undefined,
    submit: async () => false,
    restoreTranscript: (text) => current?.setDraft(text),
  });

  function cancel(): void {
    const active = controller.phase();
    if (active === "transcribing") return;
    if (current) targets.delete(current.key);
    current = undefined;
    if (active === "recording") {
      controller.store.cancelVoiceRecording();
      setTargetKey(null);
      return;
    }
    if (active === "idle") {
      setTargetKey(null);
      return;
    }
    controller.resources.voiceRequestGeneration += 1;
    controller.resources.voiceRecorder = undefined;
    controller.resources.voiceChunks = [];
    controller.store.stopVoiceStream();
    controller.store.cancelCloudStream();
    controller.resources.voiceLiveRequest = undefined;
    controller.setPhase("idle");
    setTargetKey(null);
  }

  return {
    get phase() {
      return controller.phase();
    },
    get targetKey() {
      return targetKey();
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
      targets.set(next.key, next);
      setTargetKey(next.key);
      next.showError(null);
      void controller.store.startVoiceRecording();
    },
    onCancel: cancel,
    onFinish() {
      if (controller.phase() !== "recording") return;
      controller.store.stopVoiceRecording();
    },
  };
}
