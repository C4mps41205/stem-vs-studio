import { describe, expect, it } from "vitest";
import {
  LOG_BUFFER_MAX_ENTRIES,
  LOG_MESSAGE_MAX_LENGTH,
  LogStore,
  type LogEntry,
} from "./logs.store.js";

let sequence = 0;

function makeEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  sequence += 1;
  return {
    id: `entry-${sequence}`,
    timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
    level: "info",
    source: "api",
    message: `message ${sequence}`,
    ...overrides,
  };
}

describe("LogStore", () => {
  it("returns entries newest first", () => {
    const store = new LogStore();
    const first = makeEntry();
    const second = makeEntry();

    store.append(first);
    store.append(second);

    expect(store.query().map((entry) => entry.id)).toEqual([second.id, first.id]);
  });

  it("treats level as a minimum filter", () => {
    const store = new LogStore();
    store.append(makeEntry({ level: "debug" }));
    store.append(makeEntry({ level: "info" }));
    store.append(makeEntry({ level: "warn" }));
    store.append(makeEntry({ level: "error" }));

    expect(store.query({ level: "warn" }).map((entry) => entry.level)).toEqual(["error", "warn"]);
    expect(store.query({ level: "debug" })).toHaveLength(4);
    expect(store.query({ level: "error" }).map((entry) => entry.level)).toEqual(["error"]);
  });

  it("filters by source", () => {
    const store = new LogStore();
    store.append(makeEntry({ source: "api" }));
    const web = makeEntry({ source: "web" });
    store.append(web);

    expect(store.query({ source: "web" }).map((entry) => entry.id)).toEqual([web.id]);
    expect(store.query({ source: "api" })).toHaveLength(1);
  });

  it("filters by since timestamp", () => {
    const store = new LogStore();
    const first = makeEntry({ timestamp: "2026-01-01T00:00:00.000Z" });
    const second = makeEntry({ timestamp: "2026-01-02T00:00:00.000Z" });
    const third = makeEntry({ timestamp: "2026-01-03T00:00:00.000Z" });
    [first, second, third].forEach((entry) => store.append(entry));

    expect(store.query({ since: "2026-01-02T00:00:00.000Z" }).map((entry) => entry.id)).toEqual([
      third.id,
      second.id,
    ]);
    expect(store.query({ since: "2026-01-04T00:00:00.000Z" })).toEqual([]);
  });

  it("applies the limit and defaults to 100 entries", () => {
    const store = new LogStore();
    for (let index = 0; index < 120; index += 1) store.append(makeEntry());

    expect(store.query()).toHaveLength(100);
    expect(store.query({ limit: 3 })).toHaveLength(3);
    expect(store.query({ limit: 0 })).toHaveLength(1);
    expect(store.query({ limit: 1000 })).toHaveLength(120);
  });

  it("evicts the oldest entries when the buffer is full", () => {
    const store = new LogStore(3);
    const entries = [makeEntry(), makeEntry(), makeEntry(), makeEntry(), makeEntry()];
    entries.forEach((entry) => store.append(entry));

    expect(store.size).toBe(3);
    expect(store.query().map((entry) => entry.id)).toEqual([
      entries[4].id,
      entries[3].id,
      entries[2].id,
    ]);
  });

  it("keeps eviction order across multiple wraparounds", () => {
    const store = new LogStore(3);
    const entries = Array.from({ length: 8 }, () => makeEntry());
    entries.forEach((entry) => store.append(entry));

    expect(store.size).toBe(3);
    expect(store.query().map((entry) => entry.id)).toEqual([
      entries[7].id,
      entries[6].id,
      entries[5].id,
    ]);
  });

  it("keeps at most 500 entries by default", () => {
    expect(LOG_BUFFER_MAX_ENTRIES).toBe(500);
    const store = new LogStore();
    const entries = Array.from({ length: LOG_BUFFER_MAX_ENTRIES + 1 }, () => makeEntry());
    entries.forEach((entry) => store.append(entry));

    expect(store.size).toBe(LOG_BUFFER_MAX_ENTRIES);
    expect(store.query({ limit: 500 })[0].id).toBe(entries[entries.length - 1].id);
    expect(store.query({ limit: 500 })[499].id).toBe(entries[1].id);
  });

  it("caps the message length", () => {
    const store = new LogStore();
    store.append(makeEntry({ message: "x".repeat(5000) }));

    expect(store.query()[0].message).toHaveLength(LOG_MESSAGE_MAX_LENGTH);
  });

  it("drops secret-looking context keys case-insensitively", () => {
    const store = new LogStore();
    store.append(
      makeEntry({
        context: {
          password: "p",
          Authorization: "a",
          api_key: "k",
          nested: { refreshToken: "r", keep: "k" },
          safe: 1,
        },
      })
    );

    expect(store.query()[0].context).toEqual({ nested: { keep: "k" }, safe: 1 });
  });

  it("caps the context depth", () => {
    const store = new LogStore();
    store.append(makeEntry({ context: { a: { b: { c: { d: { e: { f: "deep" } } } } } } }));

    expect(JSON.stringify(store.query()[0].context)).toContain("[truncated]");
  });

  it("replaces an oversized context with a truncation marker", () => {
    const store = new LogStore();
    const oversized = Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [`key${index}`, "x".repeat(2000)])
    );
    store.append(makeEntry({ context: oversized }));

    expect(store.query()[0].context).toEqual({ truncated: true });
  });

  it("clears all entries", () => {
    const store = new LogStore();
    store.append(makeEntry());
    store.clear();

    expect(store.query()).toEqual([]);
    expect(store.size).toBe(0);
  });
});
