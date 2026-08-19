import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";

import Grocery from "@/app/models/grocery.model";
import Hub from "@/app/models/hub.model";
import User from "@/app/models/user.model";
import connectDb from "@/lib/db";
import { getOrderFeeSettings } from "@/lib/order-settings";
import {
  normalizeCoordinates,
  normalizeDeliveryType,
  normalizeOrderItems,
  OrderValidationError,
} from "@/lib/order-validation";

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

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json();
    if (!isRecord(rawBody)) throw new OrderValidationError("Invalid request body.");

    const items = normalizeOrderItems(rawBody.items);
    const deliveryType = normalizeDeliveryType(rawBody.deliveryType);
    const address = normalizeCoordinates(rawBody.address);
    for (const item of items) {
      if (!mongoose.isValidObjectId(item.productId)) {
        throw new OrderValidationError("Cart contains an invalid product.");
      }
    }

    const connectedHubId =
      typeof rawBody.connectedHubId === "string" && rawBody.connectedHubId
        ? rawBody.connectedHubId
        : null;
    if (connectedHubId && !mongoose.isValidObjectId(connectedHubId)) {
      throw new OrderValidationError("Invalid hub.");
    }

    await connectDb();

    let nearestHub = connectedHubId
      ? await Hub.findOne({ _id: connectedHubId, isActive: true }).lean()
      : null;
    if (!nearestHub) {
      nearestHub = await Hub.findOne({
        isActive: true,
        location: {
          $near: {
            $geometry: { type: "Point", coordinates: [address.longitude, address.latitude] },
            $maxDistance: 50_000,
          },
        },
      }).lean();
    }
    if (!nearestHub && deliveryType !== "farm-pickup") {
      return NextResponse.json({ message: "No active hub is available for this order." }, { status: 400 });
    }

    const settings = await getOrderFeeSettings();
    let subtotal = 0;
    let sellerSubtotal = 0;

    for (const item of items) {
      const product = await Grocery.findOne({ _id: item.productId, status: { $ne: "inactive" } });
      if (!product) {
        return NextResponse.json({ message: "A product in your cart no longer exists." }, { status: 404 });
      }
      if (product.stock < item.quantity) {
        return NextResponse.json(
          { message: `${product.name} has only ${product.stock} units available.` },
          { status: 409 },
        );
      }

      const activePrice =
        item.quantity >= (product.retailLimit || 3)
          ? product.wholesalePrice
          : product.retailPrice;
      if (!Number.isFinite(activePrice) || activePrice < 0) {
        return NextResponse.json({ message: `${product.name} has invalid pricing.` }, { status: 409 });
      }

      const itemTotal = activePrice * item.quantity;
      subtotal += itemTotal;
      const seller = await User.findById(product.seller).select("role").lean();
      if (seller?.role !== "hub") sellerSubtotal += itemTotal;
    }

    subtotal = roundMoney(subtotal);
    sellerSubtotal = roundMoney(sellerSubtotal);

    let platformFee = 0;
    if (deliveryType !== "farm-pickup" && sellerSubtotal > 0) {
      platformFee =
        settings.platformFeeTiers.find(
          (tier) => sellerSubtotal >= tier.minAmount && sellerSubtotal <= tier.maxAmount,
        )?.fee ?? 0;
    }

    let deliveryFee = 0;
    if (deliveryType === "home-delivery") {
      const hubCoordinates = nearestHub?.location?.coordinates;
      if (!hubCoordinates || hubCoordinates.length < 2) {
        return NextResponse.json({ message: "Could not calculate distance to the hub." }, { status: 400 });
      }
      const distance = distanceInKm(
        address.latitude,
        address.longitude,
        hubCoordinates[1],
        hubCoordinates[0],
      );
      if (distance > settings.hubCoverageRadiusKm) {
        return NextResponse.json({
          success: false,
          isOutOfRadius: true,
          message: `Outside delivery radius of ${settings.hubCoverageRadiusKm}km.`,
        });
      }
      deliveryFee = roundMoney(
        settings.baseDeliveryFee + Math.ceil(distance) * settings.deliveryFeePerKm,
      );
    }

    const gstAmount =
      deliveryType === "farm-pickup"
        ? 0
        : roundMoney((subtotal * settings.gstPercentage) / 100);

    return NextResponse.json({
      success: true,
      preview: {
        subTotal: subtotal,
        platformFee: roundMoney(platformFee),
        deliveryFee,
        gstAmount,
        finalTotal: roundMoney(subtotal + platformFee + deliveryFee + gstAmount),
      },
    });
  } catch (error: unknown) {
    if (error instanceof OrderValidationError) {
      return NextResponse.json({ message: error.message }, { status: 400 });
    }
    console.error("Order preview error:", error);
    return NextResponse.json({ success: false, message: "Internal server error" }, { status: 500 });
  }
}
