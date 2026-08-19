import { NextResponse } from "next/server";
import { v2 as cloudinary } from "cloudinary";
import { auth } from "@/auth";

// 1. Configure Cloudinary with Server-Side Keys
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

export async function POST(req: Request) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        if (
            !process.env.CLOUDINARY_CLOUD_NAME ||
            !process.env.CLOUDINARY_API_KEY ||
            !process.env.CLOUDINARY_API_SECRET
        ) {
            return NextResponse.json({ error: "Media service is not configured" }, { status: 503 });
        }

        const body = await req.json().catch(() => ({}));
        const { paramsToSign } = body;
        const timestamp = paramsToSign?.timestamp;
        const folder = paramsToSign?.folder;
        const now = Math.floor(Date.now() / 1000);
        if (!Number.isInteger(timestamp) || Math.abs(now - timestamp) > 5 * 60) {
            return NextResponse.json({ error: "Invalid upload timestamp" }, { status: 400 });
        }
        if (!["chat_media", "dehati_reels"].includes(folder)) {
            return NextResponse.json({ error: "Invalid upload folder" }, { status: 400 });
        }
        if (folder === "dehati_reels" && !["seller", "hub", "admin"].includes(session.user.role)) {
            return NextResponse.json({ error: "Seller access required" }, { status: 403 });
        }

        const safeParams: Record<string, string | number> = { timestamp, folder };
        if (folder === "dehati_reels") {
            safeParams.eager = "w_300,h_300,c_pad,ac_none";
        }

        const signature = cloudinary.utils.api_sign_request(
            safeParams,
            process.env.CLOUDINARY_API_SECRET,
        );

        return NextResponse.json({ 
            signature,
            apiKey: process.env.CLOUDINARY_API_KEY,
            cloudName: process.env.CLOUDINARY_CLOUD_NAME
        });

    } catch (error) {
        console.error("Signing Error:", error);
        return NextResponse.json({ error: "Could not authorize media upload" }, { status: 500 });
    }
}
