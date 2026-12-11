import { test } from "node:test";
import assert from "node:assert/strict";
import { addTransfer, phoneKey, phonePending, phoneStore } from "@/lib/transferStore";

class MemStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
  key() { return null; }
  get length() { return this.data.size; }
}

const GW16 = { gameweek: 16, deadline: "2026-12-19T13:30:00Z" };
const GW17 = { gameweek: 17, deadline: "2026-12-26T13:30:00Z" };
const before = new Date("2026-12-18T12:00:00Z");
const after = new Date("2026-12-19T14:00:00Z");

test("phonePending keeps this week's plan, drops repeats and junk", () => {
  const file = { gameweek: 16, deadline: GW16.deadline, transfers: [{ out: 1, in: 2 }, { out: 1, in: 2 }, { out: "x", in: 5 }, null] };
  assert.deepEqual(phonePending(file, GW16, before).map((t) => [t.out, t.in]), [[1, 2]]);
  assert.deepEqual(phonePending("garbage", GW16, before), []);
  assert.deepEqual(phonePending(null, GW16, before), []);
});

test("a plan clears at its deadline, even while the forecast still targets that week", () => {
  const file = { gameweek: 16, deadline: GW16.deadline, transfers: [{ out: 1, in: 2 }] };
  assert.equal(phonePending(file, GW16, before).length, 1);
  assert.equal(phonePending(file, GW16, after).length, 0, "past the deadline");
  assert.equal(phonePending(file, GW17, before).length, 0, "the forecast moved on a week");
});

test("addTransfer stamps savedAt and reports a duplicate without adding it twice", () => {
  const a = addTransfer([], 1, 2, undefined, before);
  assert.equal(a.duplicate, false);
  assert.deepEqual(a.transfers, [{ out: 1, in: 2, savedAt: before.toISOString() }]);
  const b = addTransfer(a.transfers, 1, 2, "again", before);
  assert.equal(b.duplicate, true);
  assert.equal(b.transfers.length, 1);
});

test("phoneStore saves and removes on this phone only, per team, and never asks for a rebuild", async () => {
  const storage = new MemStorage() as unknown as Storage;
  const store = phoneStore("999111", GW16, storage, () => before);
  assert.equal(store.kind, "phone");
  const saved = await store.save(1, 2, "note");
  assert.equal(saved.rebuild, "none");
  assert.equal(saved.transfers.length, 1);
  const file = JSON.parse(storage.getItem(phoneKey("999111"))!);
  assert.equal(file.gameweek, 16);
  assert.equal(file.deadline, GW16.deadline);
  assert.equal(storage.getItem(phoneKey("123")), null, "another team's plan is untouched");
  await store.save(3, 4);
  const removed = await store.remove(1, 2);
  assert.deepEqual(removed.transfers.map((t) => [t.out, t.in]), [[3, 4]]);
});

test("a last week's plan is replaced, not added to, on the next save", async () => {
  const storage = new MemStorage() as unknown as Storage;
  storage.setItem(phoneKey("999111"), JSON.stringify({ gameweek: 16, deadline: GW16.deadline, transfers: [{ out: 9, in: 8 }] }));
  const r = await phoneStore("999111", GW17, storage, () => after).save(1, 2);
  assert.deepEqual(r.transfers.map((t) => [t.out, t.in]), [[1, 2]]);
});

test("saving after the deadline says so instead of keeping a plan nothing will show", async () => {
  const storage = new MemStorage() as unknown as Storage;
  await assert.rejects(phoneStore("999111", GW16, storage, () => after).save(1, 2), /deadline has passed/);
});

test("a browser that won't store says so in plain words", async () => {
  const full = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } } as unknown as Storage;
  await assert.rejects(phoneStore("999111", GW16, full, () => before).save(1, 2), /won't keep a plan/);
  await assert.rejects(phoneStore("999111", GW16, null, () => before).save(1, 2), /won't keep a plan/);
});
