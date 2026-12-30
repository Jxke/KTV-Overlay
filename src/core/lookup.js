export class LookupCoordinator {
  #store;
  #inflight = new Map();
  #active = null;
  #generation = 0;
  #now;
  constructor({ store = {}, now = Date.now } = {}) { this.#store = store; this.#now = now; }
  cancel() {
    this.#generation++;
    if (this.#active) { this.#active.controller.abort(); this.#inflight.delete(this.#active.key); }
    this.#active = null;
  }
  async getOrFetch(key, fetcher) {
    const cached = this.#store[key];
    if (cached && cached.expiresAt > this.#now()) return cached.value;
    const existing = this.#inflight.get(key);
    if (existing?.controller.signal.aborted) this.#inflight.delete(key);
    const validExisting = this.#inflight.get(key);
    if (validExisting) return validExisting.promise;
    if (this.#active) { this.#active.controller.abort(); this.#inflight.delete(this.#active.key); }
    const controller = new AbortController();
    const generation = ++this.#generation;
    const active = { key, controller, generation };
    this.#active = active;
    const promise = (async () => {
      try {
        const value = await fetcher(controller.signal);
        if (generation !== this.#generation || controller.signal.aborted) return undefined;
        this.#store[key] = { value, expiresAt: this.#now() + (value ? 7 * 86400000 : 6 * 3600000) };
        return value;
      } catch (error) {
        if (generation !== this.#generation || controller.signal.aborted) return undefined;
        // A failed provider request is not evidence that a track has no lyrics.
        // Leave it uncached so a later playback/retry can try again.
        throw error;
      } finally {
        if (this.#inflight.get(key)?.promise === promise) this.#inflight.delete(key);
        if (this.#active === active) this.#active = null;
      }
    })();
    this.#inflight.set(key, { promise, controller });
    return promise;
  }
}
