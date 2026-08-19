import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const apiRoot = path.join(process.cwd(), "src", "app", "api");

function routeFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];

  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(entryPath);
    return /^route\.tsx?$/.test(entry.name) ? [entryPath] : [];
  });
}

test("debug API routes are not deployable", () => {
  assert.deepEqual(routeFiles(path.join(apiRoot, "debug")), []);
});

test("the debug seller-promotion page is not deployable", () => {
  assert.equal(
    existsSync(path.join(process.cwd(), "src", "app", "[locale]", "debug", "page.tsx")),
    false,
  );
});

test("every admin API route performs an authentication check", () => {
  const unguarded = routeFiles(path.join(apiRoot, "admin")).filter((file) => {
    return !readFileSync(file, "utf8").includes("auth(");
  });

  assert.deepEqual(unguarded, []);
});

test("every cron API route performs secret authorization", () => {
  const unguarded = routeFiles(path.join(apiRoot, "cron")).filter((file) => {
    return !readFileSync(file, "utf8").includes("isValidCronAuthorization");
  });

  assert.deepEqual(unguarded, []);
});
