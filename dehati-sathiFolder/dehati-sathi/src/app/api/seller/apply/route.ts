import { auth } from "@/auth";
import connectDb from "@/lib/db";
import User from "@/app/models/user.model";
import Hub from "@/app/models/hub.model";
import { getPlatformSettings } from "@/modules/platform/settings/service";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (!session || !session.user?.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        const body = await req.json();
        const { shopName, shopAddress, gstin } = body;

        if (!shopName || !shopAddress) {
            return NextResponse.json({ message: "Shop Name and Address are required" }, { status: 400 });
        }

        await connectDb();
        const settings = await getPlatformSettings();

        // 1. Fetch User to get their Location
        const user = await User.findById(session.user.id);
        if (!user || !user.location || !user.location.coordinates) {
             return NextResponse.json({ message: "Please set your location on the map first." }, { status: 400 });
        }

        let hubId = (user as any).connectedHub;
        let hubName = "Connected Hub";

        if (!hubId) {
            // 2. Find the nearest hub inside the configured service radius.
            const nearbyHub = await Hub.findOne({
                location: {
                    $near: {
                        $geometry: { 
                            type: "Point", 
                            coordinates: user.location.coordinates // [lng, lat]
                        },
                        $maxDistance: settings.hubCoverageRadiusKm * 1000
                    }
                }
            });

            // 3. REJECT if no Hub found
            if (!nearbyHub) {
                return NextResponse.json({ 
                    success: false, 
                    message: `Service Unavailable: No Dehati Hub found within ${settings.hubCoverageRadiusKm}km of your location.`
                }, { status: 400 });
            }
            
            hubId = nearbyHub._id;
            hubName = nearbyHub.name;
        }

        // Check auto-approve setting
        const autoApprove = settings.autoApproveSellers;

        // 4. Update user with seller application
        const updatedUser = await User.findByIdAndUpdate(
            session.user.id,
            {
                sellerStatus: autoApprove ? 'approved' : 'pending',
                role: autoApprove ? 'seller' : user.role,
                connectedHub: hubId,
                sellerDetails: {
                    shopName,
                    shopAddress,
                    gstin
                }
            },
            { new: true }
        );

        // 5. Send notifications to Hub Manager and Admins
        try {
            const { createNotification } = await import("@/lib/notify");
            
            // Notify Hub Manager
            const hubManager = await User.findOne({ role: 'hub', connectedHub: hubId });
            if (hubManager) {
                await createNotification({
                    recipientId: hubManager._id.toString(),
                    type: 'system',
                    message: `New seller application from ${updatedUser?.name || 'User'} for "${shopName}".`
                });
            }

            // Notify Admins
            const admins = await User.find({ role: 'admin' });
            for (const admin of admins) {
                await createNotification({
                    recipientId: admin._id.toString(),
                    type: 'system',
                    message: `New seller application from ${updatedUser?.name || 'User'} for "${shopName}" (Hub: ${hubName}).`
                });
            }
        } catch (notifErr) {
            console.error("Failed to send seller application notifications:", notifErr);
        }

        return NextResponse.json({ success: true, user: updatedUser, hub: hubName });

    } catch (error: any) {
        return NextResponse.json({ message: error.message || "Application failed" }, { status: 500 });
    }
}
