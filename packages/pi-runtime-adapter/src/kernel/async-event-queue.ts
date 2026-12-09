export class AsyncEventQueue<T> implements AsyncIterable<T> {
  private values: (T | undefined)[] = [];
  private head = 0;
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = [];
  private closed = false;
  private peakLength = 0;

  get size(): number {
    return this.values.length - this.head;
  }

  get peakSize(): number {
    return this.peakLength;
  }

  push(value: T): void {
    if (this.closed) {
      return;
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value, done: false });
      return;
    }
    this.values.push(value);
    const currentSize = this.values.length - this.head;
    if (currentSize > this.peakLength) {
      this.peakLength = currentSize;
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) {
      waiter({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.head < this.values.length) {
          const value = this.values[this.head]!;
          this.values[this.head] = undefined;
          this.head += 1;
          if (this.head >= 64 && this.head * 2 >= this.values.length) {
            this.values = this.values.slice(this.head);
            this.head = 0;
          }
          return Promise.resolve({ value, done: false });
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined, done: true });
        }
        return new Promise<IteratorResult<T>>((resolve) =>
          this.waiters.push(resolve)
        );
      }
    };
  }
}
