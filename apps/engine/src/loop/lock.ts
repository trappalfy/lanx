/** One task at a time per key, in order of arrival. */
export class KeyedLock {
  private tail = new Map<string, Promise<unknown>>();

  busy(key: string): boolean {
    return this.tail.has(key);
  }

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.tail.get(key) ?? Promise.resolve();
    const next = prev.then(task, task);
    const mark = next.then(
      () => {},
      () => {},
    );
    this.tail.set(key, mark);
    void mark.then(() => {
      if (this.tail.get(key) === mark) this.tail.delete(key);
    });
    return next;
  }
}
