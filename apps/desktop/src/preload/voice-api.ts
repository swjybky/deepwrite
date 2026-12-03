import type { VoiceApi } from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

export const voice: VoiceApi = {
  getSettings: () => callCommand("voice.getSettings"),
  saveSettings: (input) => callCommand("voice.saveSettings", input),
  getUsage: () => callCommand("voice.getUsage"),
  transcribe: (input) => callCommand("voice.transcribe", input),
  cancel: (input) => callVoidCommand("voice.cancel", input),
  requestMicrophoneAccess: () => callCommand("voice.requestMicrophoneAccess")
};
