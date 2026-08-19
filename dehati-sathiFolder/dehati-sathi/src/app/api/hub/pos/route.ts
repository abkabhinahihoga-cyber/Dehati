import crypto from "node:crypto";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import Grocery from "@/app/models/grocery.model";
import Hub from "@/app/models/hub.model";
import Order from "@/app/models/order.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import {
  normalizeDeliveryType,
  normalizeIdempotencyKey,
  normalizeOrderAddress,
  normalizeOrderItems,
  OrderValidationError,
} from "@/lib/order-validation";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function deterministicPosOrderId(hubManagerId: string, idempotencyKey: string): mongoose.Types.ObjectId {
  const bytes = crypto
    .createHash("sha256")
    .update(`pos:${hubManagerId}:${idempotencyKey}`)
    .digest()
    .subarray(0, 12);
  return new mongoose.Types.ObjectId(bytes);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export async function POST(req: NextRequest) {
  try {
    const authSession = await auth();
    if (!authSession?.user?.id || authSession.user.role !== "hub") {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 403 });
    }

    const rawBody: unknown = await req.json();
    if (!isRecord(rawBody)) throw new OrderValidationError("Invalid request body.");
    if (typeof rawBody.customerId !== "string" || !mongoose.isValidObjectId(rawBody.customerId)) {
      throw new OrderValidationError("Invalid customer.");
    }
    const customerId = rawBody.customerId;
    if (!Array.isArray(rawBody.items)) throw new OrderValidationError("Cart is empty.");

    const items = normalizeOrderItems(
      rawBody.items.map((rawItem) => {
        if (!isRecord(rawItem)) throw new OrderValidationError("Invalid cart item.");
        return { product: rawItem.groceryId, quantity: rawItem.quantity };
      }),
    );
    for (const item of items) {
      if (!mongoose.isValidObjectId(item.productId)) {
        throw new OrderValidationError("Cart contains an invalid product.");
      }
    }

    const paymentMethod = rawBody.paymentMethod;
    if (paymentMethod !== "cod" && paymentMethod !== "upi") {
      throw new OrderValidationError("Invalid payment method.");
    }
    const deliveryType = normalizeDeliveryType(rawBody.deliveryType);
    if (deliveryType === "farm-pickup") {
      throw new OrderValidationError("Farm pickup is not supported by hub POS.");
    }
    const idempotencyKey = normalizeIdempotencyKey(req.headers.get("idempotency-key"));

    await connectDb();

    const hubManagerId = authSession.user.id;
    const orderId = deterministicPosOrderId(hubManagerId, idempotencyKey);
    const existingOrder = await Order.findById(orderId);
    if (existingOrder) {
      return NextResponse.json(
        { success: true, message: "Order already placed.", orderId: existingOrder._id, duplicate: true },
        { status: 200 },
      );
    }

    const mongoSession = await mongoose.startSession();
    try {
      await mongoSession.withTransaction(async () => {
        const hub = await Hub.findOne({ managerId: hubManagerId, isActive: true }).session(mongoSession);
        if (!hub) throw new OrderValidationError("Active hub not found.");

        const customer = await User.findOne({
          _id: customerId,
          connectedHub: hub._id,
          isBlocked: { $ne: true },
        }).session(mongoSession);
        if (!customer) throw new OrderValidationError("Customer is not active under this hub.");

        const connectedSellerIds = await User.find({ connectedHub: hub._id, role: "seller" })
          .distinct("_id")
          .session(mongoSession);
        const allowedSellerIds = [new mongoose.Types.ObjectId(hubManagerId), ...connectedSellerIds];

        const orderItems: Array<{
          product: mongoose.Types.ObjectId;
          name: string;
          price: number;
          unit: string;
          images: string[];
          quantity: number;
          seller: mongoose.Types.ObjectId;
        }> = [];

        for (const item of items) {
          const grocery = await Grocery.findOneAndUpdate(
            {
              _id: item.productId,
              seller: { $in: allowedSellerIds },
              status: { $ne: "inactive" },
              stock: { $gte: item.quantity },
            },
            { $inc: { stock: -item.quantity } },
            { new: true, session: mongoSession },
          );
          if (!grocery) {
            throw new OrderValidationError("A product is unavailable or has insufficient stock.");
          }
          if (!Number.isFinite(grocery.price) || grocery.price < 0) {
            throw new OrderValidationError(`${grocery.name} has invalid pricing.`);
          }

          orderItems.push({
            product: grocery._id,
            name: grocery.name,
            price: roundMoney(grocery.price),
            unit: grocery.unit,
            images: grocery.images.slice(0, 10),
            quantity: item.quantity,
            seller: grocery.seller,
          });
        }

        const totalAmount = roundMoney(
          orderItems.reduce((total, item) => total + item.price * item.quantity, 0),
        );
        const address =
          deliveryType === "hub-pickup"
            ? normalizeOrderAddress({
                fullName: customer.name,
                mobile: customer.mobile ?? "",
                fullAddress: `${hub.name} - Hub Pickup POS Sale`,
                latitude: hub.location.coordinates[1],
                longitude: hub.location.coordinates[0],
              }, deliveryType)
            : normalizeOrderAddress(rawBody.addressData, deliveryType);

        await Order.create(
          [
            {
              _id: orderId,
              user: customer._id,
              idempotencyKey,
              items: orderItems,
              totalAmount,
              paymentMethod,
              isPaid: true,
              status: "delivered",
              deliveryType,
              connectedHub: hub._id,
              address,
              trackingLogs: [
                { status: "delivered", timestamp: new Date(), user: new mongoose.Types.ObjectId(hubManagerId) },
              ],
            },
          ],
          { session: mongoSession },
        );
      });
    } catch (error: unknown) {
      if (isDuplicateKeyError(error)) {
        const duplicateOrder = await Order.findById(orderId);
        if (duplicateOrder) {
          return NextResponse.json(
            { success: true, message: "Order already placed.", orderId: duplicateOrder._id, duplicate: true },
            { status: 200 },
          );
        }
      }
      throw error;
    } finally {
      await mongoSession.endSession();
    }

    return NextResponse.json({ success: true, message: "Order placed successfully", orderId }, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof OrderValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    console.error("POS API Error:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
