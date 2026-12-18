type WritingContextUpdatedListener = (bookId: string, content?: string) => void;

const listeners = new Set<WritingContextUpdatedListener>();

/** Subscribes to renderer-side AGENTS.md commits so open context panels sync immediately. */
export function subscribeWritingContextUpdated(
  listener: WritingContextUpdatedListener
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Notifies open AGENTS.md panels that a work's context was persisted or undone. */
export function notifyWritingContextUpdated(
  bookId: string,
  content?: string
): void {
  for (const listener of [...listeners]) {
    listener(bookId, content);
  }
}
