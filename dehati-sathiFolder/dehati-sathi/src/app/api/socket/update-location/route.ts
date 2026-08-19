import { auth } from "@/auth";
import Order from "@/app/models/order.model";
import connectDb from "@/lib/db";
import User from "@/app/models/user.model";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (session?.user?.role !== "deliveryBoy" || !session.user.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        await connectDb();
        const { latitude, longitude } = await req.json().catch(() => ({}));
        if (
            typeof latitude !== "number" ||
            !Number.isFinite(latitude) ||
            latitude < -90 ||
            latitude > 90 ||
            typeof longitude !== "number" ||
            !Number.isFinite(longitude) ||
            longitude < -180 ||
            longitude > 180
        ) {
            return NextResponse.json({ message: "Invalid coordinates" }, { status: 400 });
        }

        const hasActiveAssignment = await Order.exists({
            assignedDeliveryBoy: session.user.id,
            status: "out_for_delivery",
        });
        if (!hasActiveAssignment) {
            return NextResponse.json({ message: "No active delivery assignment" }, { status: 403 });
        }

        const user = await User.findOneAndUpdate({
            _id: session.user.id,
            role: "deliveryBoy",
            deliveryStatus: "approved",
            isBlocked: { $ne: true },
        }, {
            location: {
                type: "Point",
                coordinates: [longitude, latitude],
            }
        });

        if (!user) {
            return NextResponse.json({ message: "User not found" }, { status: 404 });
        }

        return NextResponse.json({ message: "Location updated", success: true });

    } catch (error) {
        console.error("Location API Error:", error);
        return NextResponse.json({ message: "Could not update location" }, { status: 500 });
    }
}
