import {
  DwPresetChangeSchema,
  type AgentUserInputRequestedPayload,
  type DwPresetChange,
  type SessionUserInputResponsePayload
} from "@deepwrite/contracts";

/** A one-use consent for the exact preset change shown in the window's review card. */
export class PresetChangeReviews {
  private readonly pending = new Map<
    string,
    {
      request: AgentUserInputRequestedPayload;
      accepted: boolean;
    }
  >();

  receive(request: AgentUserInputRequestedPayload): void {
    if (request.source !== "dw_preset_change" || !request.presetReview) return;
    this.pending.set(request.runId, { request, accepted: false });
  }

  answer(response: SessionUserInputResponsePayload): void {
    const pending = this.pending.get(response.runId);
    if (
      !pending ||
      pending.request.sessionId !== response.sessionId ||
      pending.request.requestId !== response.requestId
    )
      return;
    const answer = response.answers[0];
    pending.accepted =
      response.answers.length === 1 &&
      answer?.id === "preset-change" &&
      answer.selectedOptionIds?.length === 1 &&
      answer.selectedOptionIds[0] === "accept" &&
      !answer.text?.trim();
  }

  take(
    runId: string,
    sessionId: string,
    requestId: string,
    change: DwPresetChange
  ): void {
    const pending = this.pending.get(runId);
    if (
      !pending?.accepted ||
      pending.request.sessionId !== sessionId ||
      pending.request.requestId !== requestId ||
      JSON.stringify(
        DwPresetChangeSchema.strip().parse(pending.request.presetReview)
      ) !== JSON.stringify(DwPresetChangeSchema.strip().parse(change))
    ) {
      throw new Error("预设修改尚未通过对应的差异审阅，不能保存。");
    }
    this.clear(runId);
  }

  clear(runId: string): void {
    this.pending.delete(runId);
  }

  clearRequest(runId: string, requestId: string): void {
    if (this.pending.get(runId)?.request.requestId === requestId)
      this.clear(runId);
  }
}

export const presetChangeReviews = new PresetChangeReviews();
