import { auth } from "@/auth";
import Hub from "@/app/models/hub.model";
import Notification from "@/app/models/notification.model";
import Order from "@/app/models/order.model";
import Settlement from "@/app/models/settlement.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import {
  calculateLegacyPaid,
  calculateSettlementAmounts,
  generateSettlementCode,
  hashSettlementCode,
  roundSettlementMoney,
} from "@/lib/settlement";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const MAX_SETTLEMENT_LINES = 5_000;

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (session?.user?.role !== "hub" || !session.user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { sellerId } = await req.json().catch(() => ({}));
    if (typeof sellerId !== "string" || !mongoose.isValidObjectId(sellerId)) {
      return NextResponse.json({ error: "Invalid seller" }, { status: 400 });
    }
    const settlementSecret = process.env.SETTLEMENT_OTP_SECRET;
    if (!settlementSecret || settlementSecret.length < 32) {
      return NextResponse.json({ error: "Settlement verification is not configured" }, { status: 503 });
    }

    await connectDb();
    const hub = await Hub.findOne({ managerId: session.user.id, isActive: true }).lean();
    if (!hub) return NextResponse.json({ error: "Active hub not found" }, { status: 404 });

    const seller = await User.findOne({
      _id: sellerId,
      connectedHub: hub._id,
      role: "seller",
      sellerStatus: "approved",
      isBlocked: { $ne: true },
    })
      .select("_id name payoutHistory")
      .lean();
    if (!seller) return NextResponse.json({ error: "Seller not found" }, { status: 404 });

    const now = new Date();
    await Settlement.updateMany(
      {
        hub: hub._id,
        seller: seller._id,
        status: "pending",
        codeExpiresAt: { $lte: now },
      },
      { $set: { status: "expired" }, $unset: { codeHash: 1 } },
    );
    const existing = await Settlement.exists({
      hub: hub._id,
      seller: seller._id,
      status: "pending",
    });
    if (existing) {
      return NextResponse.json(
        { error: "A settlement code is already pending for this seller" },
        { status: 409 },
      );
    }

    const orders = await Order.find({
      connectedHub: hub._id,
      status: { $in: ["delivered", "completed"] },
      items: {
        $elemMatch: {
          seller: seller._id,
          settlementId: null,
        },
      },
    })
      .select("_id items")
      .sort({ createdAt: 1 })
      .lean();

    const lines: Array<{
      order: mongoose.Types.ObjectId;
      item: mongoose.Types.ObjectId;
      grossAmount: number;
    }> = [];
    let unsettledGross = 0;
    for (const order of orders as any[]) {
      for (const item of order.items) {
        if (item.seller?.toString() !== seller._id.toString() || item.settlementId) continue;
        const grossAmount = roundSettlementMoney(Number(item.price) * Number(item.quantity));
        if (!Number.isFinite(grossAmount) || grossAmount < 0) {
          return NextResponse.json({ error: "An order contains invalid settlement values" }, { status: 409 });
        }
        lines.push({ order: order._id, item: item._id, grossAmount });
        unsettledGross = roundSettlementMoney(unsettledGross + grossAmount);
      }
    }
    if (lines.length === 0) {
      return NextResponse.json({ error: "No unsettled order earnings" }, { status: 400 });
    }
    if (lines.length > MAX_SETTLEMENT_LINES) {
      return NextResponse.json(
        { error: "Settlement is too large; contact an administrator to split historical records" },
        { status: 413 },
      );
    }

    const consumedLegacy = await Settlement.aggregate([
      { $match: { hub: hub._id, seller: seller._id, status: "completed" } },
      { $group: { _id: null, amount: { $sum: "$legacyPaidOffset" } } },
    ]);
    const legacyPaidOffset = Math.max(
      0,
      calculateLegacyPaid(seller.payoutHistory as any[]) -
        (Number(consumedLegacy[0]?.amount) || 0),
    );
    const { grossAmount, taxAmount, netAmount } = calculateSettlementAmounts(
      unsettledGross,
      legacyPaidOffset,
    );
    if (netAmount <= 0) {
      return NextResponse.json({ error: "No pending amount to settle" }, { status: 400 });
    }

    const settlementId = new mongoose.Types.ObjectId();
    const code = generateSettlementCode();
    const codeHash = hashSettlementCode(
      settlementId.toString(),
      code,
      settlementSecret,
    );
    const codeExpiresAt = new Date(now.getTime() + CODE_LIFETIME_MS);

    const mongoSession = await mongoose.startSession();
    try {
      await mongoSession.withTransaction(async () => {
        await Settlement.create([{
          _id: settlementId,
          hub: hub._id,
          seller: seller._id,
          initiatedBy: session.user.id,
          grossAmount,
          taxAmount,
          netAmount,
          legacyPaidOffset,
          lines,
          codeHash,
          codeExpiresAt,
          status: "pending",
        }], { session: mongoSession });

        await Notification.create([{
          recipient: seller._id,
          sender: session.user.id,
          type: "system",
          message: `Settlement initiated for ₹${netAmount}. Share this 6-digit code with the hub manager within 10 minutes: ${code}`,
          relatedId: settlementId.toString(),
        }], { session: mongoSession });
      });
    } finally {
      await mongoSession.endSession();
    }

    return NextResponse.json({
      success: true,
      settlementId,
      grossAmount,
      taxAmount,
      netAmount,
      expiresAt: codeExpiresAt,
      message: "Settlement initiated. Code sent to the seller.",
    }, { status: 201 });
  } catch (error: any) {
    if (error?.code === 11000) {
      return NextResponse.json(
        { error: "A settlement code is already pending for this seller" },
        { status: 409 },
      );
    }
    console.error("Settlement initiation error:", error);
    return NextResponse.json({ error: "Could not initiate settlement" }, { status: 500 });
  }
}
