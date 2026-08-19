import { NextResponse } from "next/server";
import connectDb from "@/lib/db";
import Hub from "@/app/models/hub.model";
import { auth } from "@/auth";

export async function POST(req: Request) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }
        if (session.user.role !== "admin") {
            return NextResponse.json({ message: "Forbidden" }, { status: 403 });
        }

        await connectDb();
        const body = await req.json();
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const lat = Number(body.lat);
        const lng = Number(body.lng);

        if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            return NextResponse.json({ message: "Valid hub name, latitude, and longitude are required." }, { status: 400 });
        }

        // FIXED: Changed '-' to '='
        const newHub = await Hub.create({
            name,
            location: {
                type: 'Point',
                coordinates: [lng, lat],
                address: typeof body.address === "string" ? body.address.trim() : undefined,
            }
        });

        return NextResponse.json({ success: true, hub: newHub });
    } catch (error: unknown) {
        console.error("Create hub error:", error);
        return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
    }
}
