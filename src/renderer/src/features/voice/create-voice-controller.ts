import { appendVoiceTranscript } from "@openbot/ui/voice-recording";
import { createSignal, onCleanup } from "solid-js";
import { EMPTY_DRAFT } from "../conversation/composer-draft";
import type { ComposerDraft } from "../conversation/conversation-types";
import { createVoiceStore, VOICE_LEVEL_COUNT, type VoiceStoreDeps } from "../conversation/stores/voice-store";

export interface VoiceControllerOptions {
  agentId: () => string | undefined;
  serverId: () => string;
  draftKey: () => string;
  draft: () => string;
  setDraft: (text: string) => void;
  showError: (message: string | null) => void;
  viewIsMounted: () => boolean;
  setComposerFocusRequest?: () => void;
  submit: (override?: { text: string }) => Promise<boolean>;
  restoreTranscript?: (text: string) => void;
}

export function createVoiceController(options: VoiceControllerOptions) {
  const [phase, setPhase] = createSignal<ReturnType<VoiceStoreDeps["voicePhase"]>>("idle");
  const [levels, setLevels] = createSignal<number[]>(Array.from({ length: VOICE_LEVEL_COUNT }, () => 0));
  const [elapsedSeconds, setElapsedSeconds] = createSignal(0);
  const [liveText, setLiveText] = createSignal("");
  const [modelProgress, setModelProgress] = createSignal<number | null>(null);
  let mounted = true;
  const draft = (): ComposerDraft => ({ ...EMPTY_DRAFT, text: options.draft() });
  const key = () => options.draftKey();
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
        const agentId = options.agentId();
        return agentId ? { id: agentId } : undefined;
      },
      get server() {
        return { id: options.serverId() };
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
    drafts: () => ({ [key()]: draft() }),
    setDrafts: (update) => options.setDraft(update({ [key()]: draft() })[key()]?.text ?? ""),
    setConversationErrors: (update) => options.showError(update({})[key()] ?? null),
    setComposerError: options.showError,
    setComposerFocusRequest: options.setComposerFocusRequest ?? (() => {}),
    clearConversationError: () => options.showError(null),
    setConversationError: (_target, message) => options.showError(message),
    viewIsMounted: () => mounted && options.viewIsMounted(),
    hooks: {
      saveEdit: async () => false,
      submit: async (override) => options.submit(override === undefined ? undefined : { text: override.text }),
      restoreTranscript: (_target, transcript) => {
        if (options.restoreTranscript) options.restoreTranscript(transcript);
        else options.setDraft(appendVoiceTranscript(options.draft(), transcript));
      },
    },
  });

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
    phase,
    levels,
    elapsedSeconds,
    liveText,
    modelProgress,
    resources,
    store,
    setPhase,
  };
}
