import { auth } from "@/auth";
import Order from "@/app/models/order.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import { completeDeliveryWithCode } from "@/lib/delivery-verification";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

const ACTIONS = new Set(["assign_to_me", "start_delivery", "verify_delivery"]);

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await auth();
    if (session?.user?.role !== "deliveryBoy" || !session.user.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const { action, otp } = await req.json().catch(() => ({}));
    if (!mongoose.isValidObjectId(id) || typeof action !== "string" || !ACTIONS.has(action)) {
      return NextResponse.json({ message: "Invalid delivery action" }, { status: 400 });
    }

    await connectDb();
    const driver = await User.findOne({
      _id: session.user.id,
      role: "deliveryBoy",
      deliveryStatus: "approved",
      isBlocked: { $ne: true },
    })
      .select("_id connectedHub")
      .lean();
    if (!driver) {
      return NextResponse.json({ message: "Approved delivery account required" }, { status: 403 });
    }

    if (action === "assign_to_me") {
      if (!driver.connectedHub) {
        return NextResponse.json({ message: "Connect to a hub before accepting orders" }, { status: 403 });
      }
      const order = await Order.findOneAndUpdate(
        {
          _id: id,
          connectedHub: driver.connectedHub,
          status: "ready_at_hub",
          $or: [
            { assignedDeliveryBoy: null },
            { assignedDeliveryBoy: { $exists: false } },
          ],
        },
        {
          $set: {
            assignedDeliveryBoy: driver._id,
            deliveryBoyStatus: "accepted",
            isOpenForDelivery: false,
          },
          $push: {
            trackingLogs: { status: "driver_assigned", timestamp: new Date(), user: driver._id },
          },
        },
        { new: true },
      );
      if (!order) {
        return NextResponse.json({ message: "Order is unavailable or already assigned" }, { status: 409 });
      }
      return NextResponse.json({ success: true, message: "Order assigned to you" });
    }

    if (action === "start_delivery") {
      const order = await Order.findOneAndUpdate(
        { _id: id, assignedDeliveryBoy: driver._id, status: "ready_at_hub" },
        {
          $set: { status: "out_for_delivery" },
          $push: {
            trackingLogs: { status: "out_for_delivery", timestamp: new Date(), user: driver._id },
          },
        },
        { new: true },
      );
      if (!order) {
        return NextResponse.json({ message: "Order is not ready or assigned to you" }, { status: 403 });
      }
      return NextResponse.json({ success: true, message: "Started delivery" });
    }

    if (typeof otp !== "string" || !/^\d{4}$/.test(otp)) {
      return NextResponse.json({ message: "Enter the buyer's 4-digit delivery code" }, { status: 400 });
    }
    const result = await completeDeliveryWithCode({
      orderId: id,
      driverId: session.user.id,
      otp,
      completedStatus: "completed",
    });
    if (result === "locked") {
      return NextResponse.json({ message: "Too many wrong codes. Try again in 15 minutes" }, { status: 429 });
    }
    if (result !== "completed") {
      return NextResponse.json({ message: "Invalid code or order state" }, { status: 400 });
    }
    return NextResponse.json({ success: true, message: "Delivery completed successfully" });
  } catch (error) {
    console.error("Delivery order action error:", error);
    return NextResponse.json({ message: "Could not update delivery" }, { status: 500 });
  }
}
