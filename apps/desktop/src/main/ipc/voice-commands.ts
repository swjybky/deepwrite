import {
  VoiceSettingsSchema,
  VoiceTranscribeResultSchema,
  VoiceUsageSchema,
  VoiceTtsLocalStatusSchema,
  VoiceTtsSettingsSchema,
  VoiceTtsSpeakStreamResultSchema,
  type CommandEnvelope,
  type CommandResult
} from "@deepwrite/contracts";
import type { VoiceService } from "../voice/voice-service";
import type { VoiceTtsService } from "../voice/tts-service";
import { rejectedResult } from "./errors";

export async function handleVoiceCommands(
  command: CommandEnvelope,
  service: VoiceService,
  ttsService: VoiceTtsService,
  ownerId: number,
  requestMicrophoneAccess: () => Promise<boolean>
): Promise<CommandResult | undefined> {
  if (!command.type.startsWith("voice.")) return undefined;
  try {
    let payload: unknown;
    switch (command.type) {
      case "voice.getSettings":
        payload = VoiceSettingsSchema.parse(await service.getSettings());
        break;
      case "voice.saveSettings":
        payload = VoiceSettingsSchema.parse(
          await service.saveSettings(command.payload)
        );
        break;
      case "voice.getUsage":
        payload = VoiceUsageSchema.parse(await service.getUsage());
        break;
      case "voice.transcribe":
        payload = VoiceTranscribeResultSchema.parse(
          await service.transcribe(command.payload, ownerId)
        );
        break;
      case "voice.cancel":
        payload = {
          cancelled: service.cancel(command.payload.requestId, ownerId)
        };
        break;
      case "voice.requestMicrophoneAccess":
        payload = await requestMicrophoneAccess();
        break;
      case "voice.tts.getSettings":
        payload = VoiceTtsSettingsSchema.parse(await ttsService.getSettings());
        break;
      case "voice.tts.saveSettings":
        payload = VoiceTtsSettingsSchema.parse(
          await ttsService.saveSettings(command.payload)
        );
        break;
      case "voice.tts.speakStream":
        payload = VoiceTtsSpeakStreamResultSchema.parse(
          await ttsService.speakStream(command.payload, ownerId)
        );
        break;
      case "voice.tts.cancel":
        await ttsService.cancel(command.payload.requestId, ownerId);
        payload = {};
        break;
      case "voice.tts.setPaused":
        ttsService.setPaused(
          command.payload.requestId,
          command.payload.paused,
          ownerId
        );
        payload = {};
        break;
      case "voice.tts.getLocalStatus":
        payload = VoiceTtsLocalStatusSchema.parse(
          await ttsService.getLocalStatus()
        );
        break;
      case "voice.tts.installLocal":
        payload = VoiceTtsLocalStatusSchema.parse(
          await ttsService.installLocal(command.payload, ownerId)
        );
        break;
      case "voice.tts.cancelLocalInstall":
        payload = VoiceTtsLocalStatusSchema.parse(
          await ttsService.cancelLocalInstall(ownerId)
        );
        break;
      case "voice.tts.uninstallLocal":
        payload = VoiceTtsLocalStatusSchema.parse(
          await ttsService.uninstallLocal(ownerId)
        );
        break;
      case "voice.tts.chooseLocalDirectory": {
        const status = await ttsService.chooseLocalDirectory(ownerId);
        payload = status ? VoiceTtsLocalStatusSchema.parse(status) : null;
        break;
      }
      default:
        return undefined;
    }
    return { status: "accepted", requestId: command.id, payload };
  } catch (error) {
    return rejectedResult(
      command.id,
      "voice.operation_failed",
      error instanceof Error ? error.message : "语音操作失败，请重试。"
    );
  }
}
