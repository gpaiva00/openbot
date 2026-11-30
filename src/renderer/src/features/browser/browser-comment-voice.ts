import type { VoicePhase } from "@openbot/ui/features/conversation/VoiceRecordingMorph";
import { appendVoiceTranscript } from "@openbot/ui/voice-recording";
import { createSignal, onCleanup } from "solid-js";
import { EMPTY_DRAFT } from "../conversation/composer-draft";
import { composerDraftKey } from "../conversation/conversation-keys";
import type { ComposerDraft } from "../conversation/conversation-types";
import { createVoiceStore, VOICE_LEVEL_COUNT, type VoiceStoreDeps } from "../conversation/stores/voice-store";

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
  const [phase, setPhase] = createSignal<VoicePhase>("idle");
  const [, setLevels] = createSignal<number[]>(Array.from({ length: VOICE_LEVEL_COUNT }, () => 0));
  const [elapsedSeconds, setElapsedSeconds] = createSignal(0);
  const [liveText, setLiveText] = createSignal("");
  const [modelProgress, setModelProgress] = createSignal<number | null>(null);
  const [targetKey, setTargetKey] = createSignal<string | null>(null);
  const targets = new Map<string, BrowserCommentVoiceTarget>();
  let current: BrowserCommentVoiceTarget | undefined;
  let mounted = true;
  const composerKey = (target: BrowserCommentVoiceTarget) =>
    composerDraftKey({ agentId: target.key, serverId: "local" });
  const draftOf = (target: BrowserCommentVoiceTarget): ComposerDraft => ({ ...EMPTY_DRAFT, text: target.draft() });
  const resources: VoiceStoreDeps["resources"] = {
    voiceSubmitRequest: undefined,
    voiceDisposed: false,
    voiceRequestGeneration: 0,
    voiceRecorder: undefined,
    voiceStream: undefined,
    voiceRecordingTimer: undefined,
    voiceElapsedTimer: undefined,
    voiceChunks: [],
    voiceLiveRequest: undefined,
    voiceCloudStream: undefined,
    voiceMeterStop: undefined,
    voiceAgentId: undefined,
    voiceServerId: undefined,
    voiceThreadSend: false,
  };
  const store = createVoiceStore({
    props: {
      get agent() {
        const currentKey = current?.key;
        return currentKey ? { id: currentKey } : undefined;
      },
      get server() {
        return { id: "local" };
      },
    },
    resources,
    voicePhase: phase,
    setVoicePhase: setPhase,
    setVoiceModelProgress: setModelProgress,
    voiceElapsedSeconds: elapsedSeconds,
    setVoiceElapsedSeconds: setElapsedSeconds,
    setVoiceLiveTranscript: (transcript) => setLiveText(transcript?.text ?? ""),
    voiceThreadKey: () => undefined,
    setVoiceThreadKey: () => {},
    setVoiceLevels: setLevels,
    drafts: () => (current ? { [composerKey(current)]: draftOf(current) } : {}),
    setDrafts: (update) => {
      for (const [draftKey, draft] of Object.entries(update({}))) {
        if (!draft) continue;
        for (const target of targets.values()) if (composerKey(target) === draftKey) target.setDraft(draft.text);
      }
    },
    setConversationErrors: (update) => {
      for (const [draftKey, message] of Object.entries(update({}))) {
        for (const target of targets.values()) if (composerKey(target) === draftKey) target.showError(message);
      }
    },
    setComposerError: (error) => current?.showError(error),
    setComposerFocusRequest: () => {},
    clearConversationError: (target) => targets.get(target.agentId)?.showError(null),
    setConversationError: (target, message) => targets.get(target.agentId)?.showError(message),
    viewIsMounted: () => mounted && current !== undefined,
    hooks: {
      saveEdit: async () => false,
      submit: async () => false,
      restoreTranscript: (target, transcript) => {
        const own = targets.get(target.agentId);
        if (own) own.setDraft(appendVoiceTranscript(own.draft(), transcript));
      },
    },
  });

  function cancel(): void {
    const active = phase();
    if (active === "transcribing") return;
    if (current) targets.delete(current.key);
    current = undefined;
    if (active === "recording") {
      store.cancelVoiceRecording();
      setTargetKey(null);
      return;
    }
    if (active === "idle") {
      setTargetKey(null);
      return;
    }
    resources.voiceRequestGeneration += 1;
    resources.voiceRecorder = undefined;
    resources.voiceChunks = [];
    store.stopVoiceStream();
    store.cancelCloudStream();
    resources.voiceLiveRequest = undefined;
    setLiveText("");
    setModelProgress(null);
    setPhase("idle");
    setTargetKey(null);
  }

  onCleanup(() => {
    mounted = false;
    resources.voiceDisposed = true;
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    if (resources.voiceElapsedTimer) clearInterval(resources.voiceElapsedTimer);
    if (resources.voiceRecorder?.state === "recording") resources.voiceRecorder.stop();
    for (const track of resources.voiceStream?.getTracks() ?? []) track.stop();
    resources.voiceMeterStop?.();
    store.cancelCloudStream();
  });

  return {
    get phase() {
      return phase();
    },
    get targetKey() {
      return targetKey();
    },
    get elapsedSeconds() {
      return elapsedSeconds();
    },
    get liveText() {
      return liveText();
    },
    get modelProgress() {
      return modelProgress();
    },
    onStart(next) {
      if (phase() !== "idle") return;
      current = next;
      targets.set(next.key, next);
      setTargetKey(next.key);
      next.showError(null);
      void store.startVoiceRecording();
    },
    onCancel: cancel,
    onFinish() {
      if (phase() !== "recording") return;
      store.stopVoiceRecording();
    },
  };
}
