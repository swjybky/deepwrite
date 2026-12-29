import { ipcRenderer } from "electron";
import type { VoiceApi, VoiceTtsStreamEvent } from "@deepwrite/contracts";
import { VOICE_TTS_EVENT_CHANNEL } from "@deepwrite/contracts/preload";
import { callCommand, callVoidCommand } from "./command";

export const voice: VoiceApi = {
  getSettings: () => callCommand("voice.getSettings"),
  saveSettings: (input) => callCommand("voice.saveSettings", input),
  getUsage: () => callCommand("voice.getUsage"),
  transcribe: (input) => callCommand("voice.transcribe", input),
  cancel: (input) => callVoidCommand("voice.cancel", input),
  requestMicrophoneAccess: () => callCommand("voice.requestMicrophoneAccess"),
  tts: {
    getSettings: () => callCommand("voice.tts.getSettings"),
    saveSettings: (input) => callCommand("voice.tts.saveSettings", input),
    speakStream: (input) => callCommand("voice.tts.speakStream", input),
    cancel: (input) => callVoidCommand("voice.tts.cancel", input),
    setPaused: (input) => callVoidCommand("voice.tts.setPaused", input),
    getLocalStatus: () => callCommand("voice.tts.getLocalStatus"),
    installLocal: (input) => callCommand("voice.tts.installLocal", input ?? {}),
    cancelLocalInstall: () => callCommand("voice.tts.cancelLocalInstall"),
    uninstallLocal: () => callCommand("voice.tts.uninstallLocal"),
    chooseLocalDirectory: () => callCommand("voice.tts.chooseLocalDirectory"),
    subscribe(listener: (event: VoiceTtsStreamEvent) => void): () => void {
      const handler = (
        _event: Electron.IpcRendererEvent,
        rawEvent: unknown
      ): void => {
        if (
          !rawEvent ||
          typeof rawEvent !== "object" ||
          typeof (rawEvent as { kind?: unknown }).kind !== "string"
        ) {
          console.warn("DeepWrite discarded an invalid read-aloud event.");
          return;
        }
        listener(rawEvent as VoiceTtsStreamEvent);
      };
      ipcRenderer.on(VOICE_TTS_EVENT_CHANNEL, handler);
      return () => ipcRenderer.removeListener(VOICE_TTS_EVENT_CHANNEL, handler);
    }
  }
};
