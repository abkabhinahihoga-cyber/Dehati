import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("chat APIs derive senders and ownership from the authenticated session", () => {
  for (const route of [
    "src/app/api/chat/[id]/route.ts",
    "src/app/api/chat/conversations/route.ts",
    "src/app/api/chat/create/route.ts",
    "src/app/api/chat/message/route.ts",
    "src/app/api/chat/message/delete/route.ts",
    "src/app/api/chat/status/route.ts",
  ]) {
    assert.match(source(route), /await auth\(\)/, `${route} must authenticate`);
  }

  const sendRoute = source("src/app/api/chat/message/route.ts");
  assert.match(sendRoute, /participants: session\.user\.id/);
  assert.match(sendRoute, /sender: session\.user\.id/);
  assert.doesNotMatch(sendRoute, /senderId/);

  const historyRoute = source("src/app/api/chat/[id]/route.ts");
  assert.match(historyRoute, /participants: session\.user\.id/);
  assert.match(historyRoute, /deletedFor: \{ \$ne: session\.user\.id \}/);
});

test("realtime rooms are signed and cannot be joined by client-supplied identity", () => {
  const connectRoute = source("src/app/api/socket/connect/route.ts");
  const socketServer = source("../socketServer/index.js");

  assert.match(connectRoute, /issueSocketToken/);
  assert.match(connectRoute, /participants: userId/);
  assert.match(connectRoute, /user: userId/);
  assert.match(socketServer, /io\.use\(/);
  assert.match(socketServer, /verifySocketToken/);
  assert.doesNotMatch(socketServer, /socket\.on\(["']join-room/);
  assert.doesNotMatch(socketServer, /socket\.on\(["']track-driver/);
  assert.doesNotMatch(socketServer, /socket\.on\(["']send-message/);
  assert.doesNotMatch(socketServer, /\{ userId, latitude, longitude \}/);
});

test("location persistence derives the driver from the authenticated session", () => {
  const locationRoute = source("src/app/api/socket/update-location/route.ts");
  assert.match(locationRoute, /session\?\.user\?\.role !== "deliveryBoy"/);
  assert.match(locationRoute, /assignedDeliveryBoy: session\.user\.id/);
  assert.match(locationRoute, /_id: session\.user\.id/);
  assert.doesNotMatch(locationRoute, /const \{ userId/);
});

test("delivery offers and mutations remain scoped to an approved local driver", () => {
  const dashboardRoute = source("src/app/api/delivery/dashboard/route.ts");
  const actionRoute = source("src/app/api/delivery/orders/[id]/action/route.ts");
  const verification = source("src/lib/delivery-verification.ts");

  assert.match(dashboardRoute, /deliveryStatus: "approved"/);
  assert.match(dashboardRoute, /connectedHub: driver\.connectedHub/);
  assert.match(dashboardRoute, /assignedDeliveryBoy: driver\._id/);
  assert.match(dashboardRoute, /-deliveryOtp -pickupOtp -sellerHandoverCode -rejectionOtp/);
  assert.doesNotMatch(dashboardRoute, /Order\.findById\(/);

  assert.match(actionRoute, /deliveryStatus: "approved"/);
  assert.match(actionRoute, /assignedDeliveryBoy: driver\._id/);
  assert.doesNotMatch(actionRoute, /session\.user\.role !== "deliveryBoy" &&/);

  assert.match(verification, /MAX_FAILED_ATTEMPTS = 5/);
  assert.match(verification, /deliveryOtpLockedUntil/);
});

test("the internal socket relay requires a bearer credential", () => {
  const emitHelper = source("src/lib/emitEventHandler.ts");
  const socketServer = source("../socketServer/index.js");
  assert.match(emitHelper, /Authorization: `Bearer \$\{internalSecret\}`/);
  assert.match(socketServer, /authorizeInternalRequest/);
  assert.match(socketServer, /app\.post\("\/notify", authorizeInternalRequest/);
});
