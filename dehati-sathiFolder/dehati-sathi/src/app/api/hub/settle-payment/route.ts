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
  roundSettlementMoney,
  verifySettlementCode,
} from "@/lib/settlement";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

const MAX_CODE_ATTEMPTS = 5;
const CODE_LOCK_MS = 15 * 60 * 1000;

export async function GET() {
  try {
    const session = await auth();
    if (session?.user?.role !== "hub" || !session.user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await connectDb();
    const hub = await Hub.findOne({ managerId: session.user.id, isActive: true }).lean();
    if (!hub) return NextResponse.json({ error: "Active hub not found" }, { status: 404 });

    const sellers = await User.find({
      connectedHub: hub._id,
      role: "seller",
      sellerStatus: "approved",
      isBlocked: { $ne: true },
    })
      .select("_id name mobile payoutHistory")
      .lean();
    const sellerIds = sellers.map((seller) => seller._id);

    const revenues = sellerIds.length > 0
      ? await Order.aggregate([
          {
            $match: {
              connectedHub: hub._id,
              status: { $in: ["delivered", "completed"] },
            },
          },
          { $unwind: "$items" },
          {
            $match: {
              "items.seller": { $in: sellerIds },
            },
          },
          {
            $group: {
              _id: "$items.seller",
              totalGross: { $sum: { $multiply: ["$items.price", "$items.quantity"] } },
              unsettledGross: {
                $sum: {
                  $cond: [
                    { $eq: [{ $ifNull: ["$items.settlementId", null] }, null] },
                    { $multiply: ["$items.price", "$items.quantity"] },
                    0,
                  ],
                },
              },
            },
          },
        ])
      : [];
    const revenueBySeller = new Map(
      revenues.map((row) => [row._id.toString(), {
        totalGross: Number(row.totalGross) || 0,
        unsettledGross: Number(row.unsettledGross) || 0,
      }]),
    );

    const consumedLegacyOffsets = sellerIds.length > 0
      ? await Settlement.aggregate([
          { $match: { hub: hub._id, seller: { $in: sellerIds }, status: "completed" } },
          { $group: { _id: "$seller", amount: { $sum: "$legacyPaidOffset" } } },
        ])
      : [];
    const consumedLegacyBySeller = new Map(
      consumedLegacyOffsets.map((row) => [row._id.toString(), Number(row.amount) || 0]),
    );

    const pendingSettlements = await Settlement.find({
      hub: hub._id,
      seller: { $in: sellerIds },
      status: "pending",
      codeExpiresAt: { $gt: new Date() },
    })
      .select("seller codeExpiresAt")
      .lean();
    const pendingBySeller = new Map(
      pendingSettlements.map((settlement) => [settlement.seller.toString(), settlement.codeExpiresAt]),
    );

    const sellerData = sellers.map((seller) => {
      const revenue = revenueBySeller.get(seller._id.toString()) ?? {
        totalGross: 0,
        unsettledGross: 0,
      };
      const legacyPaid = Math.max(
        0,
        calculateLegacyPaid(seller.payoutHistory as any[]) -
          (consumedLegacyBySeller.get(seller._id.toString()) ?? 0),
      );
      const { grossAmount, taxAmount, netAmount } = calculateSettlementAmounts(
        revenue.unsettledGross,
        legacyPaid,
      );
      const totalPaid = roundSettlementMoney(
        (seller.payoutHistory ?? []).reduce(
          (total: number, payout: any) => total + (Number(payout.amount) || 0),
          0,
        ),
      );

      return {
        _id: seller._id,
        name: seller.name,
        mobile: seller.mobile || "",
        grossEarnings: roundSettlementMoney(revenue.totalGross),
        totalPaid,
        pendingEarnings: grossAmount,
        taxAmount,
        netPayable: netAmount,
        settlementPending: pendingBySeller.has(seller._id.toString()),
        pendingExpiresAt: pendingBySeller.get(seller._id.toString()) ?? null,
      };
    });

    return NextResponse.json({ success: true, sellers: sellerData });
  } catch (error) {
    console.error("Settlement GET error:", error);
    return NextResponse.json({ error: "Could not load settlements" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (session?.user?.role !== "hub" || !session.user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { sellerId, code } = await req.json().catch(() => ({}));
    if (
      typeof sellerId !== "string" ||
      !mongoose.isValidObjectId(sellerId) ||
      typeof code !== "string" ||
      !/^\d{6}$/.test(code)
    ) {
      return NextResponse.json({ error: "Invalid settlement verification" }, { status: 400 });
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
    }).select("_id name");
    if (!seller) return NextResponse.json({ error: "Seller not found" }, { status: 404 });

    const now = new Date();
    const settlement = await Settlement.findOne({
      hub: hub._id,
      seller: seller._id,
      status: "pending",
    })
      .select("+codeHash codeExpiresAt failedAttempts lockedUntil")
      .sort({ createdAt: -1 });
    if (!settlement) {
      return NextResponse.json({ error: "No pending settlement" }, { status: 404 });
    }
    if (settlement.codeExpiresAt <= now) {
      settlement.status = "expired";
      await settlement.save();
      return NextResponse.json({ error: "Settlement code expired" }, { status: 410 });
    }
    if (settlement.lockedUntil && settlement.lockedUntil > now) {
      return NextResponse.json({ error: "Too many wrong codes. Try again later" }, { status: 429 });
    }

    const codeIsValid = verifySettlementCode(
      settlement._id.toString(),
      code,
      settlement.codeHash,
      settlementSecret,
    );
    if (!codeIsValid) {
      const failed = await Settlement.findOneAndUpdate(
        {
          _id: settlement._id,
          status: "pending",
          failedAttempts: { $lt: MAX_CODE_ATTEMPTS },
        },
        { $inc: { failedAttempts: 1 } },
        { new: true },
      );
      if (failed && failed.failedAttempts >= MAX_CODE_ATTEMPTS) {
        await Settlement.updateOne(
          { _id: failed._id, status: "pending" },
          {
            $set: {
              failedAttempts: 0,
              lockedUntil: new Date(now.getTime() + CODE_LOCK_MS),
            },
          },
        );
        return NextResponse.json({ error: "Too many wrong codes. Try again later" }, { status: 429 });
      }
      return NextResponse.json({ error: "Invalid settlement code" }, { status: 400 });
    }

    const mongoSession = await mongoose.startSession();
    let paidAmount = 0;
    try {
      await mongoSession.withTransaction(async () => {
        const currentSettlement = await Settlement.findOne({
          _id: settlement._id,
          hub: hub._id,
          seller: seller._id,
          status: "pending",
          codeExpiresAt: { $gt: new Date() },
        })
          .select("+codeHash lines grossAmount taxAmount netAmount lockedUntil")
          .session(mongoSession);
        if (!currentSettlement || (currentSettlement.lockedUntil && currentSettlement.lockedUntil > new Date())) {
          throw new Error("SETTLEMENT_CHANGED");
        }
        if (!verifySettlementCode(
          currentSettlement._id.toString(),
          code,
          currentSettlement.codeHash,
          settlementSecret,
        )) {
          throw new Error("SETTLEMENT_CHANGED");
        }

        const orderIds = Array.from(
          new Set(currentSettlement.lines.map((line: any) => line.order.toString())),
        );
        const orders = await Order.find({
          _id: { $in: orderIds },
          connectedHub: hub._id,
          status: { $in: ["delivered", "completed"] },
        }).session(mongoSession);
        const ordersById = new Map(orders.map((order: any) => [order._id.toString(), order]));
        let lineGross = 0;

        for (const line of currentSettlement.lines as any[]) {
          const order = ordersById.get(line.order.toString());
          const item = order?.items.id(line.item);
          if (
            !order ||
            !item ||
            item.seller.toString() !== seller._id.toString() ||
            item.settlementId
          ) {
            throw new Error("SETTLEMENT_LINES_CHANGED");
          }
          const currentGross = roundSettlementMoney(item.price * item.quantity);
          if (Math.abs(currentGross - line.grossAmount) > 0.01) {
            throw new Error("SETTLEMENT_LINES_CHANGED");
          }
          lineGross = roundSettlementMoney(lineGross + currentGross);
          item.settlementId = currentSettlement._id;
          item.settledAt = new Date();
        }

        if (lineGross + 0.01 < currentSettlement.grossAmount) {
          throw new Error("SETTLEMENT_LINES_CHANGED");
        }
        for (const order of orders) await order.save({ session: mongoSession });

        const sellerUpdate = await User.updateOne(
          { _id: seller._id, connectedHub: hub._id, role: "seller" },
          {
            $inc: {
              walletBalance: currentSettlement.netAmount,
              totalEarnings: currentSettlement.netAmount,
            },
            $push: {
              payoutHistory: {
                amount: currentSettlement.netAmount,
                note: `Hub settlement ${currentSettlement._id}. Gross ₹${currentSettlement.grossAmount}, tax ₹${currentSettlement.taxAmount}, net ₹${currentSettlement.netAmount}`,
                adminId: session.user.id,
                settlementId: currentSettlement._id,
              },
            },
          },
          { session: mongoSession },
        );
        if (sellerUpdate.modifiedCount !== 1) throw new Error("SELLER_CHANGED");

        const completed = await Settlement.updateOne(
          { _id: currentSettlement._id, status: "pending" },
          {
            $set: { status: "completed", completedAt: new Date(), failedAttempts: 0 },
            $unset: { codeHash: 1, lockedUntil: 1 },
          },
          { session: mongoSession },
        );
        if (completed.modifiedCount !== 1) throw new Error("SETTLEMENT_CHANGED");

        await Notification.create([{
          recipient: seller._id,
          sender: session.user.id,
          type: "system",
          message: `Payment of ₹${currentSettlement.netAmount} has been settled by the hub.`,
          relatedId: currentSettlement._id.toString(),
        }], { session: mongoSession });
        paidAmount = currentSettlement.netAmount;
      });
    } finally {
      await mongoSession.endSession();
    }

    return NextResponse.json({
      success: true,
      amount: paidAmount,
      message: `Payment of ₹${paidAmount} settled for ${seller.name}.`,
    });
  } catch (error) {
    if (error instanceof Error && [
      "SETTLEMENT_CHANGED",
      "SETTLEMENT_LINES_CHANGED",
      "SELLER_CHANGED",
    ].includes(error.message)) {
      return NextResponse.json({ error: "Settlement changed; refresh and try again" }, { status: 409 });
    }
    console.error("Settlement verification error:", error);
    return NextResponse.json({ error: "Could not complete settlement" }, { status: 500 });
  }
}
