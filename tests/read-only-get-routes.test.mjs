import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const routes = [
  "app/api/settings/route.ts",
  "app/api/fleet/route.ts",
  "app/api/coordinations/route.ts",
];

function getHandlerSource(source) {
  const start = source.indexOf("export async function GET");
  const end = source.indexOf("export async function ", start + 1);
  return source.slice(start, end < 0 ? source.length : end);
}

for (const route of routes) {
  test(`${route} does not mutate data while loading`, async () => {
    const source = await readFile(`${root}/${route}`, "utf8");
    const handler = getHandlerSource(source);
    assert.ok(handler, "GET handler is present");
    assert.doesNotMatch(handler, /\b(?:INSERT|UPDATE|DELETE)\s+(?:INTO|FROM|[a-z_]+\s+SET)\b/i);
    assert.doesNotMatch(handler, /\.run\s*\(/);
  });
}
