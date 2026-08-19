import crypto from "node:crypto";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import Grocery from "@/app/models/grocery.model";
import Hub from "@/app/models/hub.model";
import Order from "@/app/models/order.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import { createNotification } from "@/lib/notify";
import { getOrderFeeSettings } from "@/lib/order-settings";
import {
  normalizeDeliveryType,
  normalizeIdempotencyKey,
  normalizeOrderAddress,
  normalizeOrderItems,
  normalizeWalletDiscount,
  OrderValidationError,
} from "@/lib/order-validation";

class OrderPlacementError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "OrderPlacementError";
  }
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function distanceInKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadiusKm = 6371;
  const latitudeDelta = (lat2 - lat1) * (Math.PI / 180);
  const longitudeDelta = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) *
      Math.cos(lat2 * (Math.PI / 180)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function deterministicOrderId(userId: string, idempotencyKey: string): mongoose.Types.ObjectId {
  const bytes = crypto
    .createHash("sha256")
    .update(`${userId}:${idempotencyKey}`)
    .digest()
    .subarray(0, 12);
  return new mongoose.Types.ObjectId(bytes);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export async function POST(req: NextRequest) {
  try {
    const authSession = await auth();
    if (!authSession?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const rawBody: unknown = await req.json();
    if (!isRecord(rawBody)) throw new OrderValidationError("Invalid request body.");

    const items = normalizeOrderItems(rawBody.items);
    const deliveryType = normalizeDeliveryType(rawBody.deliveryType);
    const address = normalizeOrderAddress(rawBody.address, deliveryType);
    const requestedWalletDiscount = normalizeWalletDiscount(rawBody.walletDiscount);
    const idempotencyKey = normalizeIdempotencyKey(req.headers.get("idempotency-key"));

    if (rawBody.paymentMethod !== "cod") {
      throw new OrderValidationError("Only cash payment is currently supported.");
    }
    for (const item of items) {
      if (!mongoose.isValidObjectId(item.productId)) {
        throw new OrderValidationError("Cart contains an invalid product.");
      }
    }

    const requestedHubId =
      typeof rawBody.connectedHubId === "string" && rawBody.connectedHubId
        ? rawBody.connectedHubId
        : authSession.user.connectedHub;
    if (requestedHubId && !mongoose.isValidObjectId(requestedHubId)) {
      throw new OrderValidationError("Invalid hub.");
    }

    await connectDb();

    const userId = authSession.user.id;
    const orderId = deterministicOrderId(userId, idempotencyKey);
    const existingOrder = await Order.findOne({ _id: orderId, user: userId });
    if (existingOrder) {
      return NextResponse.json({ success: true, order: existingOrder, duplicate: true }, { status: 200 });
    }

    let selectedHub = requestedHubId
      ? await Hub.findOne({ _id: requestedHubId, isActive: true }).lean()
      : null;
    if (!selectedHub) {
      selectedHub = await Hub.findOne({
        isActive: true,
        location: {
          $near: {
            $geometry: { type: "Point", coordinates: [address.longitude, address.latitude] },
            $maxDistance: 50_000,
          },
        },
      }).lean();
    }
    if (!selectedHub && deliveryType !== "farm-pickup") {
      throw new OrderPlacementError("No active hub is available for this order.", 400);
    }

    const hubId = selectedHub?._id ?? null;
    const hubCoordinates = selectedHub?.location?.coordinates;
    const sellerIds = new Set<string>();
    const mongoSession = await mongoose.startSession();

    try {
      await mongoSession.withTransaction(async () => {
        sellerIds.clear();

        const user = await User.findById(userId).session(mongoSession);
        if (!user) throw new OrderPlacementError("User not found.", 404);
        if (user.isBlocked) throw new OrderPlacementError("Your account has been blocked.", 403);

        const settings = await getOrderFeeSettings(mongoSession);
        const orderItems: Array<{
          product: mongoose.Types.ObjectId;
          name: string;
          price: number;
          unit: string;
          images: string[];
          seller: mongoose.Types.ObjectId;
          quantity: number;
        }> = [];

        for (const item of items) {
          const product = await Grocery.findOneAndUpdate(
            {
              _id: item.productId,
              status: { $ne: "inactive" },
              stock: { $gte: item.quantity },
            },
            { $inc: { stock: -item.quantity } },
            { new: true, session: mongoSession },
          );

          if (!product) {
            const unavailableProduct = await Grocery.findById(item.productId)
              .select("name stock")
              .session(mongoSession);
            if (!unavailableProduct) throw new OrderPlacementError("A product in your cart no longer exists.", 404);
            throw new OrderPlacementError(
              `${unavailableProduct.name} has only ${unavailableProduct.stock} units available.`,
              409,
            );
          }

          const activePrice =
            item.quantity >= (product.retailLimit || 3)
              ? product.wholesalePrice
              : product.retailPrice;
          if (!Number.isFinite(activePrice) || activePrice < 0) {
            throw new OrderPlacementError(`${product.name} has invalid pricing.`, 409);
          }

          const sellerId = product.seller.toString();
          sellerIds.add(sellerId);
          orderItems.push({
            product: product._id,
            name: product.name,
            price: roundMoney(activePrice),
            unit: product.unit,
            images: product.images.slice(0, 10),
            seller: product.seller,
            quantity: item.quantity,
          });
        }

        const sellers = await User.find({ _id: { $in: Array.from(sellerIds) } })
          .select("_id role")
          .session(mongoSession)
          .lean();
        const sellerRoles = new Map(sellers.map((seller) => [seller._id.toString(), seller.role]));

        const subtotal = roundMoney(
          orderItems.reduce((total, item) => total + item.price * item.quantity, 0),
        );
        const sellerSubtotal = roundMoney(
          orderItems.reduce(
            (total, item) =>
              sellerRoles.get(item.seller.toString()) === "hub"
                ? total
                : total + item.price * item.quantity,
            0,
          ),
        );

        let platformFee = 0;
        if (deliveryType !== "farm-pickup" && sellerSubtotal > 0) {
          platformFee =
            settings.platformFeeTiers.find(
              (tier) => sellerSubtotal >= tier.minAmount && sellerSubtotal <= tier.maxAmount,
            )?.fee ?? 0;
        }

        let deliveryFee = 0;
        if (deliveryType === "home-delivery") {
          if (!hubCoordinates || hubCoordinates.length < 2) {
            throw new OrderPlacementError("Could not calculate distance to the hub.", 400);
          }
          const distance = distanceInKm(
            address.latitude,
            address.longitude,
            hubCoordinates[1],
            hubCoordinates[0],
          );
          if (distance > settings.hubCoverageRadiusKm) {
            throw new OrderPlacementError(
              `Address is outside our ${settings.hubCoverageRadiusKm}km delivery radius.`,
              400,
            );
          }
          deliveryFee = roundMoney(
            settings.baseDeliveryFee + Math.ceil(distance) * settings.deliveryFeePerKm,
          );
        }

        const gstAmount =
          deliveryType === "farm-pickup"
            ? 0
            : roundMoney((subtotal * settings.gstPercentage) / 100);
        const beforeDiscount = roundMoney(subtotal + platformFee + deliveryFee + gstAmount);
        if (requestedWalletDiscount > beforeDiscount) {
          throw new OrderPlacementError("Wallet discount cannot exceed the order total.", 400);
        }

        if (requestedWalletDiscount > 0) {
          const walletUpdate = await User.updateOne(
            { _id: userId, walletBalance: { $gte: requestedWalletDiscount } },
            { $inc: { walletBalance: -requestedWalletDiscount } },
            { session: mongoSession },
          );
          if (walletUpdate.modifiedCount !== 1) {
            throw new OrderPlacementError("Insufficient wallet balance.", 409);
          }
        }

        await Order.create(
          [
            {
              _id: orderId,
              user: userId,
              idempotencyKey,
              items: orderItems,
              paymentMethod: "cod",
              isPaid: false,
              totalAmount: roundMoney(beforeDiscount - requestedWalletDiscount),
              walletDiscount: requestedWalletDiscount,
              platformFee: roundMoney(platformFee),
              deliveryFee,
              gstAmount,
              pickupOtp: crypto.randomInt(1000, 10_000).toString(),
              deliveryOtp: crypto.randomInt(1000, 10_000).toString(),
              address,
              deliveryType,
              connectedHub: hubId ?? undefined,
              trackingLogs: [{ status: "pending", timestamp: new Date(), user: userId }],
            },
          ],
          { session: mongoSession },
        );
      });
    } catch (error: unknown) {
      if (isDuplicateKeyError(error)) {
        const duplicateOrder = await Order.findOne({ _id: orderId, user: userId });
        if (duplicateOrder) {
          return NextResponse.json(
            { success: true, order: duplicateOrder, duplicate: true },
            { status: 200 },
          );
        }
      }
      throw error;
    } finally {
      await mongoSession.endSession();
    }

    const newOrder = await Order.findOne({ _id: orderId, user: userId });
    if (!newOrder) throw new Error("Committed order could not be loaded.");

    await Promise.all(
      Array.from(sellerIds, (sellerId) =>
        createNotification({
          recipientId: sellerId,
          message: "📦 New Order Received! Please check your seller dashboard.",
          type: "order",
          relatedId: newOrder._id.toString(),
          title: "New order received",
          url: "/seller/dashboard",
        }),
      ),
    );

    return NextResponse.json({ success: true, order: newOrder }, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof OrderValidationError) {
      return NextResponse.json({ message: error.message }, { status: 400 });
    }
    if (error instanceof OrderPlacementError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }

    console.error("Order Placement Error:", error);
    return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
  }
}
