import { createHash } from "node:crypto";

export function createCache({ ttlMs, maxEntries = 200 }) {
  const entries = new Map();

  return {
    key(parts) {
      return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    },
    get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (Date.now() - entry.createdAt > ttlMs) {
        entries.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value) {
      entries.set(key, { createdAt: Date.now(), value });
      if (entries.size > maxEntries) {
        const oldestKey = entries.keys().next().value;
        entries.delete(oldestKey);
      }
    },
    clear() {
      entries.clear();
    },
  };
}
