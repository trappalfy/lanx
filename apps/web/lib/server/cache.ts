/** Small per-process cache with request coalescing and stale-on-error. */
interface Entry<T> {
  at: number;
  value?: T;
  pending?: Promise<T> | undefined;
}
const store = new Map<string, Entry<unknown>>();

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const e = (store.get(key) ?? { at: 0 }) as Entry<T>;
  store.set(key, e as Entry<unknown>);
  if (e.value !== undefined && Date.now() - e.at < ttlMs) return e.value;
  if (!e.pending) {
    e.pending = load()
      .then((v) => {
        e.value = v;
        e.at = Date.now();
        return v;
      })
      .finally(() => {
        e.pending = undefined;
      });
  }
  const pending = e.pending;
  if (e.value !== undefined && Date.now() - e.at < ttlMs * 20) {
    // Serve stale while refreshing, and keep serving it if the refresh fails.
    pending.catch(() => {});
    return e.value;
  }
  return pending;
}
