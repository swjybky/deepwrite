export interface SessionLifecycleOperations {
  cancelPendingGeneration(): boolean;
  resetTransientConversationState(reason?: "switch-session" | "rewrite"): void;
  stopStreamingMessages(): void;
  newConversation(): void;
  selectConversation(
    nextSessionId: string,
    options?: { takeOwnership?: boolean }
  ): boolean;
}
