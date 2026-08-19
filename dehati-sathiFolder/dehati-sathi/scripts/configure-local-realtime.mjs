import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const appEnvironmentPath = resolve(".env.local");
const socketEnvironmentPath = resolve("../socketServer/.env");
const socketEnvironmentExamplePath = resolve("../socketServer/.env.example");

function lineEnding(content) {
  return content.includes("\r\n") ? "\r\n" : "\n";
}

function environmentValue(content, key) {
  const prefix = `${key}=`;
  const line = content
    .split(/\r?\n/)
    .find((candidate) => candidate.startsWith(prefix));
  if (!line) return "";
  const value = line.slice(prefix.length).trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function setEnvironmentValue(content, key, value) {
  const newline = lineEnding(content);
  const prefix = `${key}=`;
  let replaced = false;
  const lines = content.split(/\r?\n/).filter((line) => {
    if (!line.startsWith(prefix)) return true;
    if (replaced) return false;
    replaced = true;
    return true;
  });

  if (replaced) {
    const index = lines.findIndex((line) => line.startsWith(prefix));
    lines[index] = `${prefix}${value}`;
  } else {
    if (lines.length > 0 && lines.at(-1) !== "") lines.push("");
    lines.push(`${prefix}${value}`);
  }

  return lines.join(newline);
}

function validSecret(value) {
  return typeof value === "string" && value.length >= 32;
}

function generatedSecret() {
  return randomBytes(32).toString("hex");
}

function writePrivateEnvironment(path, content) {
  writeFileSync(path, content, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows does not apply POSIX modes; the file remains gitignored.
  }
}

if (!existsSync(appEnvironmentPath)) {
  throw new Error(".env.local was not found. Run this command from the Next.js app directory.");
}
if (!existsSync(socketEnvironmentExamplePath)) {
  throw new Error("../socketServer/.env.example was not found.");
}

let appEnvironment = readFileSync(appEnvironmentPath, "utf8");
const existingAuthSecret = environmentValue(appEnvironment, "SOCKET_AUTH_SECRET");
const existingInternalSecret = environmentValue(appEnvironment, "SOCKET_INTERNAL_SECRET");
const socketAuthSecret = validSecret(existingAuthSecret)
  ? existingAuthSecret
  : generatedSecret();
const socketInternalSecret = validSecret(existingInternalSecret)
  ? existingInternalSecret
  : generatedSecret();

appEnvironment = setEnvironmentValue(
  appEnvironment,
  "SOCKET_AUTH_SECRET",
  socketAuthSecret,
);
appEnvironment = setEnvironmentValue(
  appEnvironment,
  "SOCKET_INTERNAL_SECRET",
  socketInternalSecret,
);
if (!environmentValue(appEnvironment, "SOCKET_SERVER_URL")) {
  appEnvironment = setEnvironmentValue(
    appEnvironment,
    "SOCKET_SERVER_URL",
    "http://localhost:5000",
  );
}
if (!environmentValue(appEnvironment, "NEXT_PUBLIC_SOCKET_SERVER")) {
  appEnvironment = setEnvironmentValue(
    appEnvironment,
    "NEXT_PUBLIC_SOCKET_SERVER",
    "http://localhost:5000",
  );
}
writePrivateEnvironment(appEnvironmentPath, appEnvironment);

let socketEnvironment = existsSync(socketEnvironmentPath)
  ? readFileSync(socketEnvironmentPath, "utf8")
  : readFileSync(socketEnvironmentExamplePath, "utf8");
socketEnvironment = setEnvironmentValue(socketEnvironment, "PORT", "5000");
socketEnvironment = setEnvironmentValue(
  socketEnvironment,
  "NEXT_BASE_URL",
  "http://localhost:3000",
);
socketEnvironment = setEnvironmentValue(
  socketEnvironment,
  "SOCKET_AUTH_SECRET",
  socketAuthSecret,
);
socketEnvironment = setEnvironmentValue(
  socketEnvironment,
  "SOCKET_INTERNAL_SECRET",
  socketInternalSecret,
);

const appRedisUrl = environmentValue(appEnvironment, "REDIS_URL");
if (!environmentValue(socketEnvironment, "REDIS_URL") && appRedisUrl) {
  socketEnvironment = setEnvironmentValue(socketEnvironment, "REDIS_URL", appRedisUrl);
}
writePrivateEnvironment(socketEnvironmentPath, socketEnvironment);

const redisConfigured = Boolean(environmentValue(socketEnvironment, "REDIS_URL"));
console.log("Local realtime secrets are configured in both environment files.");
console.log(`Socket Redis configuration: ${redisConfigured ? "present" : "missing"}.`);
console.log("Secret values were not printed and both files remain gitignored.");
if (!redisConfigured) {
  console.log("Add REDIS_URL to .env.local, then run this command again.");
  process.exitCode = 1;
}
