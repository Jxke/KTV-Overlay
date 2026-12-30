// Every profile save serializes the catalog cache. Keep the newest automatic
// entries and leave pinned imports and edited lyrics outside the budget.
const MAX_CATALOG_ENTRIES = 128;

export class LookupCoordinator {
  #store;
  #active = null;
  #now;
  constructor({ store = {}, now = Date.now } = {}) {
    this.#store = store;
    this.#now = now;
    this.#prune();
  }
  #prune() {
    const now = this.#now();
    const automatic = [];
    for (const [key, entry] of Object.entries(this.#store)) {
      if (entry?.manual || /-import$/.test(entry?.value?.source)) continue;
      if (entry?.expiresAt > now) automatic.push(key);
      else delete this.#store[key];
    }
    for (let i = 0; i < automatic.length - MAX_CATALOG_ENTRIES; i++) delete this.#store[automatic[i]];
  }
  cancel() {
    const previous = this.#active;
    this.#active = null;
    previous?.controller.abort();
  }
  async getOrFetch(key, fetcher) {
    if (this.#active && this.#active.key === key) return this.#active.promise;
    this.cancel();
    const cached = this.#store[key];
    if (cached && cached.expiresAt > this.#now()) return cached.value;
    const active = { key, controller: new AbortController() };
    this.#active = active;
    active.promise = this.#fetch(active, fetcher);
    return active.promise;
  }
  async #fetch(active, fetcher) {
    const { key, controller } = active;
    try {
      const value = await fetcher(controller.signal);
      if (this.#active !== active) return undefined;
      // Reinsert expired entries so they count as the newest lookup.
      delete this.#store[key];
      this.#store[key] = { value, expiresAt: this.#now() + (value ? 7 * 86400000 : 6 * 3600000) };
      this.#prune();
      return value;
    } catch (error) {
      if (this.#active !== active) return undefined;
      // Provider failures do not establish that a track has no lyrics.
      throw error;
    } finally {
      if (this.#active === active) this.#active = null;
    }
  }
}
