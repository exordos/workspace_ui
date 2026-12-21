import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { nextMemberJoinOrder } from "./call-link-admission.lib";

it("keeps increasing across concurrent tabs even if the previous request times out", async () => {
  vi.resetModules();
  const second = await import("./call-link-admission.lib");
  const expired = await nextMemberJoinOrder();
  const orders = await Promise.all([second.nextMemberJoinOrder(), nextMemberJoinOrder()]);
  expect(new Set(orders).size).toBe(2);
  expect(Math.min(...orders)).toBeGreaterThan(expired);
  expect(await second.nextMemberJoinOrder()).toBeGreaterThan(Math.max(...orders));
});

it("fails closed if the browser cannot allocate an order", async () => {
  const open = vi.spyOn(indexedDB, "open").mockImplementation(() => {
    throw new Error("storage unavailable");
  });
  try {
    await expect(nextMemberJoinOrder()).rejects.toThrow("storage unavailable");
  } finally {
    open.mockRestore();
  }
});
