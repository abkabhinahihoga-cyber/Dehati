export const dynamic = "force-dynamic";

import { auth } from "@/auth";
import Order from "@/app/models/order.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import { completeDeliveryWithCode } from "@/lib/delivery-verification";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

const DELIVERY_ACTIONS = new Set(["accept", "reject", "out_for_delivery", "delivered"]);

async function approvedDriver(userId: string) {
  return User.findOne({
    _id: userId,
    role: "deliveryBoy",
    deliveryStatus: "approved",
    isBlocked: { $ne: true },
  })
    .select("_id connectedHub")
    .lean();
}

function publicOffer(order: any, driverId: string) {
  if (order.assignedDeliveryBoy?.toString() === driverId) return order;

  const approximateAddress = [
    order.address?.village,
    order.address?.district,
    order.address?.pincode,
  ].filter(Boolean).join(", ");

  return {
    ...order,
    user: { name: "Customer" },
    address: {
      village: order.address?.village,
      district: order.address?.district,
      state: order.address?.state,
      pincode: order.address?.pincode,
      fullAddress: approximateAddress || "Address shared after acceptance",
    },
  };
}

export async function GET() {
  try {
    const session = await auth();
    if (session?.user?.role !== "deliveryBoy" || !session.user.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    await connectDb();
    const driver = await approvedDriver(session.user.id);
    if (!driver) {
      return NextResponse.json({ message: "Approved delivery account required" }, { status: 403 });
    }

    const availableOrderFilter = driver.connectedHub
      ? {
          assignedDeliveryBoy: null,
          connectedHub: driver.connectedHub,
          isOpenForDelivery: true,
          rejectedBy: { $ne: driver._id },
          status: { $nin: ["driver_unavailable", "cancelled", "delivered", "completed"] },
        }
      : { _id: { $exists: false } };

    const orders = await Order.find({
      $or: [
        { assignedDeliveryBoy: driver._id },
        availableOrderFilter,
      ],
    })
      .select("-deliveryOtp -pickupOtp -sellerHandoverCode -rejectionOtp")
      .populate("user", "name mobile")
      .populate("items.product", "name price images")
      .sort({ createdAt: -1 })
      .lean();

    const safeOrders = orders.map((order) => publicOffer(order, session.user.id));
    const activeTasks = safeOrders.filter(
      (order: any) => order.status === "out_for_delivery" || order.deliveryBoyStatus === "accepted",
    );
    const completedTasks = safeOrders.filter(
      (order: any) => order.status === "delivered" || order.status === "completed",
    );

    return NextResponse.json({
      success: true,
      orders: safeOrders,
      stats: {
        active: activeTasks.length,
        completed: completedTasks.length,
        earnings: completedTasks.length * 40,
      },
    });
  } catch (error) {
    console.error("Delivery dashboard error:", error);
    return NextResponse.json({ message: "Could not load delivery dashboard" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await auth();
    if (session?.user?.role !== "deliveryBoy" || !session.user.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const { orderId, action, otp } = await req.json().catch(() => ({}));
    if (
      typeof orderId !== "string" ||
      !mongoose.isValidObjectId(orderId) ||
      typeof action !== "string" ||
      !DELIVERY_ACTIONS.has(action)
    ) {
      return NextResponse.json({ message: "Invalid delivery action" }, { status: 400 });
    }

    await connectDb();
    const driver = await approvedDriver(session.user.id);
    if (!driver) {
      return NextResponse.json({ message: "Approved delivery account required" }, { status: 403 });
    }

    if (action === "accept") {
      if (!driver.connectedHub) {
        return NextResponse.json({ message: "Connect to a hub before accepting orders" }, { status: 403 });
      }

      const order = await Order.findOneAndUpdate(
        {
          _id: orderId,
          connectedHub: driver.connectedHub,
          assignedDeliveryBoy: null,
          isOpenForDelivery: true,
          rejectedBy: { $ne: driver._id },
          status: { $nin: ["driver_unavailable", "cancelled", "delivered", "completed"] },
        },
        {
          $set: {
            assignedDeliveryBoy: driver._id,
            deliveryBoyStatus: "accepted",
            status: "processing",
            isOpenForDelivery: false,
          },
          $push: {
            trackingLogs: { status: "driver_assigned", timestamp: new Date(), user: driver._id },
          },
        },
        { new: true },
      );
      if (!order) {
        return NextResponse.json({ message: "Order is no longer available" }, { status: 409 });
      }
      return NextResponse.json({ success: true, message: "Order accepted" });
    }

    if (action === "out_for_delivery") {
      const order = await Order.findOneAndUpdate(
        {
          _id: orderId,
          assignedDeliveryBoy: driver._id,
          status: { $in: ["processing", "ready_at_hub"] },
        },
        {
          $set: { status: "out_for_delivery" },
          $push: {
            trackingLogs: { status: "out_for_delivery", timestamp: new Date(), user: driver._id },
          },
        },
        { new: true },
      );
      if (!order) return NextResponse.json({ message: "Order is not assigned to you" }, { status: 403 });
      return NextResponse.json({ success: true, message: "Delivery run started" });
    }

    if (action === "delivered") {
      if (typeof otp !== "string" || !/^\d{4}$/.test(otp)) {
        return NextResponse.json({ message: "Enter the buyer's 4-digit delivery code" }, { status: 400 });
      }
      const result = await completeDeliveryWithCode({
        orderId,
        driverId: session.user.id,
        otp,
        completedStatus: "delivered",
      });
      if (result === "locked") {
        return NextResponse.json({ message: "Too many wrong codes. Try again in 15 minutes" }, { status: 429 });
      }
      if (result !== "completed") {
        return NextResponse.json({ message: "Invalid code or order state" }, { status: 400 });
      }
      return NextResponse.json({ success: true, message: "Delivery confirmed" });
    }

    const order = await Order.findOne({
      _id: orderId,
      $or: [
        { assignedDeliveryBoy: driver._id },
        ...(driver.connectedHub
          ? [{
              assignedDeliveryBoy: null,
              connectedHub: driver.connectedHub,
              isOpenForDelivery: true,
            }]
          : []),
      ],
    });
    if (!order) return NextResponse.json({ message: "Order is not available to you" }, { status: 403 });

    if (!order.rejectedBy.some((id: mongoose.Types.ObjectId) => id.toString() === session.user.id)) {
      order.rejectedBy.push(driver._id);
    }
    if (order.assignedDeliveryBoy?.toString() === session.user.id) {
      order.assignedDeliveryBoy = undefined;
      order.deliveryBoyStatus = "pending";
      order.isOpenForDelivery = true;
    }

    if (order.connectedHub) {
      const totalDrivers = await User.countDocuments({
        connectedHub: order.connectedHub,
        role: "deliveryBoy",
        deliveryStatus: "approved",
        isBlocked: { $ne: true },
      });
      const rejectedApprovedDrivers = await User.countDocuments({
        _id: { $in: order.rejectedBy },
        connectedHub: order.connectedHub,
        role: "deliveryBoy",
        deliveryStatus: "approved",
        isBlocked: { $ne: true },
      });
      if (totalDrivers > 0 && rejectedApprovedDrivers >= totalDrivers) {
        order.status = "driver_unavailable";
        order.isOpenForDelivery = false;
      }
    }
    await order.save();
    return NextResponse.json({ success: true, message: "Order rejected" });
  } catch (error) {
    console.error("Delivery action error:", error);
    return NextResponse.json({ message: "Could not update delivery" }, { status: 500 });
  }
}
