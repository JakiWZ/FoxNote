import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// vitest runs with `globals: false`, so Testing Library cannot register its own
// automatic cleanup. Without this, renders pile up across tests and queries
// start matching leftover markup from an earlier test.
afterEach(() => cleanup());

// Vitest's jsdom environment here does not expose `localStorage`, which several
// modules rely on (settings, recent vaults, panel layout). Provide a faithful
// in-memory Storage so those code paths can be tested as written, instead of
// reshaping the production code around a test limitation.
if (typeof globalThis.localStorage === "undefined") {
  class MemoryStorage implements Storage {
    private map = new Map<string, string>();
    get length() {
      return this.map.size;
    }
    clear() {
      this.map.clear();
    }
    getItem(key: string) {
      return this.map.has(key) ? this.map.get(key)! : null;
    }
    key(index: number) {
      return [...this.map.keys()][index] ?? null;
    }
    removeItem(key: string) {
      this.map.delete(key);
    }
    setItem(key: string, value: string) {
      this.map.set(key, String(value));
    }
  }
  const storage = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: storage, writable: true });
  if (typeof window !== "undefined") {
    Object.defineProperty(window, "localStorage", { value: storage, writable: true });
  }
}

// jsdom here ships no crypto.getRandomValues, which production code uses for
// the embed nonce and Tauri's mockIPC uses internally.
if (!globalThis.crypto?.getRandomValues) {
  Object.defineProperty(globalThis, "crypto", {
    value: {
      getRandomValues: <T extends ArrayBufferView>(array: T): T => {
        const view = new Uint8Array(
          array.buffer,
          array.byteOffset,
          array.byteLength
        );
        for (let i = 0; i < view.length; i++) view[i] = Math.floor(Math.random() * 256);
        return array;
      },
    },
    writable: true,
  });
}
