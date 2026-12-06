import { waitForCommand } from "../command-deadline";
import { ConversationStorageError } from "./errors";

/** A database that was not reopened is unavailable, not still swapping. */
export function createConversationSwapGate() {
  let swapping: { promise: Promise<void>; release(): void } | undefined;
  let failure: ConversationStorageError | undefined;
  return {
    get swapping() {
      return swapping !== undefined;
    },
    get available() {
      return swapping === undefined && failure === undefined;
    },
    begin() {
      if (swapping) return;
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      swapping = { promise, release };
    },
    reopened() {
      failure = undefined;
      swapping?.release();
      swapping = undefined;
    },
    finish() {
      if (!swapping) return;
      failure = new ConversationStorageError(
        "database_locked",
        "对话数据库切换失败，尚未重新打开。请重启后重试。"
      );
      swapping.release();
      swapping = undefined;
    },
    async wait() {
      if (swapping) await waitForCommand(swapping.promise);
      if (failure) throw failure;
    }
  };
}
