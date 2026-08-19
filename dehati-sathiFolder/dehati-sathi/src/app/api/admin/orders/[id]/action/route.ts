import { auth } from "@/auth";
import connectDb from "@/lib/db";
import Order from "@/app/models/order.model";
import User from "@/app/models/user.model";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const session = await auth();
        if (session?.user?.role !== 'admin') return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const { action, favor } = await req.json();
        const { id: orderId } = await params;
        await connectDb();

        const order = await Order.findById(orderId);
        if (!order) return NextResponse.json({ message: "Order not found" }, { status: 404 });

        if (action === 'resolve_dispute') {
            if (order.status !== 'under_review') {
                return NextResponse.json({ message: "Order is not in under_review state" }, { status: 400 });
            }

            if (favor === 'seller') {
                // Reverse penalty
                const sellerIds = Array.from(new Set(
                    order.items
                        .map((item: { seller?: { toString(): string } }) => item.seller?.toString())
                        .filter((sellerId: string | undefined): sellerId is string => Boolean(sellerId)),
                ));
                if (sellerIds.length !== 1) {
                    return NextResponse.json(
                        { message: "Legacy dispute resolution requires an order with exactly one seller." },
                        { status: 409 },
                    );
                }

                const seller = await User.findById(sellerIds[0]);
                if (seller) {
                    await User.findByIdAndUpdate(seller._id, {
                        $set: {
                            "sellerDetails.penaltyBalance": Math.max(0, (seller.sellerDetails?.penaltyBalance ?? 0) - 20),
                            "sellerDetails.disputeCases": Math.max(0, (seller.sellerDetails?.disputeCases ?? 0) - 1),
                        },
                    });
                }
                
                // Allow seller to fix it or cancel it
                order.status = 'processing';
                order.qualityStatus = 'pending';
                await order.save();
                
                return NextResponse.json({ success: true, message: "Dispute resolved in favor of seller. Penalty reversed." });
            } else if (favor === 'hub') {
                // Keep penalty, cancel order
                order.status = 'cancelled';
                order.qualityStatus = 'rejected';
                await order.save();
                return NextResponse.json({ success: true, message: "Dispute resolved in favor of hub. Order cancelled." });
            }
        }

        return NextResponse.json({ message: "Invalid action" }, { status: 400 });
    } catch (error: any) {
        return NextResponse.json({ message: error.message }, { status: 500 });
    }
}
