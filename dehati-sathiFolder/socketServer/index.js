import { timingSafeEqual } from "node:crypto";
import express from "express";
import http from "http";
import dotenv from "dotenv";
import { Server } from "socket.io";
import { createClient } from "redis";
import { createAdapter } from "@socket.io/redis-adapter";
import cors from "cors";
import { verifySocketToken } from "./socketAuth.js";

dotenv.config();

const socketAuthSecret = process.env.SOCKET_AUTH_SECRET;
const internalSecret = process.env.SOCKET_INTERNAL_SECRET;
if (!socketAuthSecret || socketAuthSecret.length < 32) {
  throw new Error("SOCKET_AUTH_SECRET must contain at least 32 characters");
}
if (!internalSecret || internalSecret.length < 32) {
  throw new Error("SOCKET_INTERNAL_SECRET must contain at least 32 characters");
}

const allowedOrigins = (process.env.NEXT_BASE_URL || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const app = express();
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "256kb" }));

const server = http.createServer(app);
const port = process.env.PORT || 5000;

const pubClient = createClient({ url: process.env.REDIS_URL });
const subClient = pubClient.duplicate();
const messageClient = pubClient.duplicate();

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left || "", "utf8");
  const rightBuffer = Buffer.from(right || "", "utf8");
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function isObjectId(value) {
  return typeof value === "string" && /^[a-f\d]{24}$/.test(value);
}

function isValidLocation(latitude, longitude) {
  return (
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    typeof longitude === "number" &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function authorizeInternalRequest(req, res, next) {
  const authorization = req.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!safeEqual(supplied, internalSecret)) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }
  next();
}

Promise.all([pubClient.connect(), subClient.connect(), messageClient.connect()])
  .then(() => {
    console.log("Redis connected successfully for Socket Server.");

    const io = new Server(server, {
      cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
      adapter: createAdapter(pubClient, subClient),
      maxHttpBufferSize: 256 * 1024,
    });

    io.use((socket, next) => {
      const claims = verifySocketToken(socket.handshake.auth?.token, socketAuthSecret);
      if (!claims) return next(new Error("Unauthorized"));
      socket.data.claims = claims;
      socket.data.lastLocationAt = 0;
      next();
    });

    io.on("connection", (socket) => {
      const claims = socket.data.claims;
      for (const room of claims.rooms) socket.join(room);

      socket.on("authorize-room", ({ token } = {}, acknowledge = () => {}) => {
        const additionalClaims = verifySocketToken(token, socketAuthSecret);
        if (!additionalClaims || additionalClaims.sub !== claims.sub) {
          acknowledge({ success: false });
          return;
        }
        for (const room of additionalClaims.rooms) socket.join(room);
        acknowledge({ success: true });
      });

      socket.on("update-location", async ({ latitude, longitude } = {}) => {
        if (claims.role !== "deliveryBoy" || !isValidLocation(latitude, longitude)) return;

        const now = Date.now();
        if (now - socket.data.lastLocationAt < 1000) return;
        socket.data.lastLocationAt = now;

        io.to(`tracking:${claims.sub}`).emit("driver-moved", { latitude, longitude });
        try {
          await messageClient.lPush(
            "queue:location_updates",
            JSON.stringify({ userId: claims.sub, latitude, longitude, timestamp: now }),
          );
        } catch (error) {
          console.error("Redis Push Location Error:", error.message);
        }
      });

      function authorizedChatRoom(conversationId) {
        if (!isObjectId(conversationId)) return null;
        const room = `chat:${conversationId}`;
        return socket.rooms.has(room) ? room : null;
      }

      socket.on("typing", ({ conversationId } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room) socket.to(room).emit("user-typing", { userId: claims.sub });
      });

      socket.on("stop-typing", ({ conversationId } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room) socket.to(room).emit("user-stop-typing", { userId: claims.sub });
      });

      socket.on("call-start", ({ conversationId, offer, type } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room && offer) {
          socket.to(room).emit("incoming-call", {
            offer,
            type: type === "audio" ? "audio" : "video",
          });
        }
      });

      socket.on("call-answer", ({ conversationId, answer } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room && answer) socket.to(room).emit("call-accepted", { answer });
      });

      socket.on("call-rejected", ({ conversationId } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room) socket.to(room).emit("call-rejected");
      });

      socket.on("ice-candidate", ({ conversationId, candidate } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room && candidate) socket.to(room).emit("new-ice-candidate", { candidate });
      });

      socket.on("end-call", ({ conversationId } = {}) => {
        const room = authorizedChatRoom(conversationId);
        if (room) socket.to(room).emit("call-ended");
      });
    });

    const allowedInternalEvents = new Set([
      "new-order-available",
      "receive-message",
      "message-deleted",
      "messages-seen",
      "messages-delivered",
      "order-status-updated",
    ]);

    app.post("/notify", authorizeInternalRequest, (req, res) => {
      const { event, data, room } = req.body || {};
      const validRoom =
        typeof room === "string" &&
        (/^(?:chat|order|user):[a-f\d]{24}$/.test(room) || room === "role:deliveryBoy");
      if (!allowedInternalEvents.has(event) || !validRoom) {
        return res.status(400).json({ success: false, message: "Invalid event target" });
      }

      io.to(room).emit(event, data);
      return res.status(200).json({ success: true });
    });

    server.listen(port, () => {
      console.log(`Production Socket Server running on port ${port}`);
    });
  })
  .catch((error) => {
    console.error("Failed to connect to Redis:", error);
    process.exitCode = 1;
  });
