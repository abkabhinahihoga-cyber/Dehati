import { NextResponse } from "next/server";

import { auth } from "@/auth";
import Grocery from "@/app/models/grocery.model";
import Hub from "@/app/models/hub.model";
import Order from "@/app/models/order.model";
import connectDb from "@/lib/db";
import redis from "@/lib/redis";

const MAX_SYNC_RECORDS = 500;

export async function GET(req: Request) {
  try {
    const authSession = await auth();
    if (!authSession?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const rawLastSync = searchParams.get("lastSync") ?? "0";
    const lastSync = Number(rawLastSync);
    if (!Number.isFinite(lastSync) || lastSync < 0 || lastSync > Date.now() + 60_000) {
      return NextResponse.json({ message: "Invalid lastSync timestamp." }, { status: 400 });
    }

    await connectDb();

    const userId = authSession.user.id;
    const lastSyncDate = new Date(lastSync);
    const [updatedHubs, updatedOrders] = await Promise.all([
      Hub.find({ isActive: true, updatedAt: { $gt: lastSyncDate } })
        .select("name location coverageRadius isActive updatedAt")
        .sort({ updatedAt: 1 })
        .limit(MAX_SYNC_RECORDS)
        .lean(),
      Order.find({ user: userId, updatedAt: { $gt: lastSyncDate } })
        .sort({ updatedAt: 1 })
        .limit(MAX_SYNC_RECORDS)
        .lean(),
    ]);

    let groceryFeed: unknown[] = [];
    let studentFeed: unknown[] = [];
    try {
      const [groceryIds, studentIds] = await Promise.all([
        redis.lrange(`user:rec:${userId}:grocery`, 0, 99),
        redis.lrange(`user:rec:${userId}:student`, 0, 99),
      ]);

      [groceryFeed, studentFeed] = await Promise.all([
        Grocery.find({ _id: { $in: groceryIds }, status: { $ne: "inactive" } })
          .select("name category unit images retailPrice wholesalePrice retailLimit stock productType updatedAt")
          .lean(),
        Grocery.find({ _id: { $in: studentIds }, status: { $ne: "inactive" } })
          .select("name category unit images retailPrice wholesalePrice retailLimit stock productType bookDetails updatedAt")
          .lean(),
      ]);
    } catch (error: unknown) {
      console.warn("Sync recommendations unavailable:", error);
    }

    return NextResponse.json({
      success: true,
      timestamp: Date.now(),
      data: {
        hubs: updatedHubs,
        orders: updatedOrders,
        feed: { grocery: groceryFeed, student: studentFeed },
      },
    });
  } catch (error: unknown) {
    console.error("Sync API Error:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
