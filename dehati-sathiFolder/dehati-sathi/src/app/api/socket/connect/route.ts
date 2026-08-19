import { auth } from "@/auth";
import Conversation from "@/app/models/conversation.model";
import Order from "@/app/models/order.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import { issueSocketToken } from "@/lib/socket-auth";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

interface SocketTokenRequest {
  conversationId?: unknown;
  orderId?: unknown;
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id || !session.user.role) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as SocketTokenRequest;
    const userId = session.user.id;
    const rooms = [`user:${userId}`];

    await connectDb();

    const user = await User.findOne({ _id: userId, isBlocked: { $ne: true } })
      .select("role deliveryStatus")
      .lean();
    if (!user) {
      return NextResponse.json({ message: "Account unavailable" }, { status: 403 });
    }
    const realtimeRole = user.role === "deliveryBoy" && user.deliveryStatus !== "approved"
      ? "user"
      : user.role;
    if (["deliveryBoy", "hub", "admin"].includes(realtimeRole)) {
      rooms.push(`role:${realtimeRole}`);
    }

    if (body.conversationId !== undefined) {
      if (
        typeof body.conversationId !== "string" ||
        !mongoose.isValidObjectId(body.conversationId)
      ) {
        return NextResponse.json({ message: "Invalid conversation" }, { status: 400 });
      }

      const canAccessConversation = await Conversation.exists({
        _id: body.conversationId,
        participants: userId,
      });
      if (!canAccessConversation) {
        return NextResponse.json({ message: "Conversation not found" }, { status: 404 });
      }
      rooms.push(`chat:${body.conversationId}`);
    }

    if (body.orderId !== undefined) {
      if (typeof body.orderId !== "string" || !mongoose.isValidObjectId(body.orderId)) {
        return NextResponse.json({ message: "Invalid order" }, { status: 400 });
      }

      const order = await Order.findOne({
        _id: body.orderId,
        user: userId,
        assignedDeliveryBoy: { $exists: true, $ne: null },
        status: { $nin: ["cancelled", "delivered", "completed"] },
      })
        .select("assignedDeliveryBoy")
        .lean<{ assignedDeliveryBoy: mongoose.Types.ObjectId }>();

      if (!order?.assignedDeliveryBoy) {
        return NextResponse.json({ message: "Trackable order not found" }, { status: 404 });
      }
      rooms.push(`order:${body.orderId}`);
      rooms.push(`tracking:${order.assignedDeliveryBoy.toString()}`);
    }

    const token = issueSocketToken(
      { sub: userId, role: realtimeRole, rooms },
      process.env.SOCKET_AUTH_SECRET,
    );

    return NextResponse.json({ success: true, token, expiresIn: 300 });
  } catch (error) {
    console.error("Socket token error:", error);
    return NextResponse.json(
      { message: "Realtime service is not configured" },
      { status: 503 },
    );
  }
}
