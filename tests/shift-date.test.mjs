import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({
  appType: "custom",
  configFile: false,
  root,
  resolve: { alias: { "@": root } },
  server: { middlewareMode: true },
});

after(async () => {
  await vite.close();
});

const { operationalCapacityDate } = await vite.ssrLoadModule("/lib/shift-date.ts");

test("keeps shift C linked to its starting date after midnight", () => {
  assert.equal(operationalCapacityDate("2026-12-09", "C", "00:15"), "2026-12-08");
  assert.equal(operationalCapacityDate("2026-12-09", "C", "06:59"), "2026-12-08");
});

test("uses the selected date for shift C from 07:00 onward", () => {
  assert.equal(operationalCapacityDate("2026-12-09", "C", "07:00"), "2026-12-09");
  assert.equal(operationalCapacityDate("2026-12-09", "C", "23:00"), "2026-12-09");
});

test("does not change the date of other shifts", () => {
  assert.equal(operationalCapacityDate("2026-12-09", "A", "03:00"), "2026-12-09");
  assert.equal(operationalCapacityDate("2026-12-09", "B", "03:00"), "2026-12-09");
});

test("uses the active early-morning shift when call time is still empty", () => {
  const earlyMorning = new Date(2026, 11, 9, 2, 30);
  assert.equal(operationalCapacityDate("2026-12-09", "C", "", earlyMorning), "2026-12-08");
});
