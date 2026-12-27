/** The cloud refused or lost a request. */
export class SyncTransportError extends Error {
  constructor(
    message: string,
    /** It did not answer at all or asked to wait, so the next request will most likely fare the same. */
    readonly unavailable = false
  ) {
    super(message);
  }
}
