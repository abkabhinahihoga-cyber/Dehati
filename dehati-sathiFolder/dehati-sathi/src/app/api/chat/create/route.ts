import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import Conversation from "@/app/models/conversation.model";
import User from "@/app/models/user.model";
import { auth } from "@/auth";
import mongoose from "mongoose";

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user?.id) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const { targetUserId } = await req.json().catch(() => ({}));
        if (typeof targetUserId !== "string" || !mongoose.isValidObjectId(targetUserId)) {
            return NextResponse.json({ message: "Invalid chat recipient" }, { status: 400 });
        }
        if (targetUserId === session.user.id) {
            return NextResponse.json({ message: "You cannot chat with yourself" }, { status: 400 });
        }

        await dbConnect();

        const targetUser = await User.exists({ _id: targetUserId, isBlocked: { $ne: true } });
        if (!targetUser) {
            return NextResponse.json({ message: "Chat recipient not found" }, { status: 404 });
        }

        const participantIds = [session.user.id, targetUserId].sort();
        const participantKey = participantIds.join(":");

        // Check if conversation exists
        let conversation = await Conversation.findOne({
            $or: [
                { participantKey },
                { participants: { $all: participantIds, $size: 2 } },
            ],
        });

        // If not, create new
        if (!conversation) {
            conversation = await Conversation.create({
                participants: participantIds,
                participantKey,
                lastMessage: "Started a conversation",
            });
        } else if (!conversation.participantKey) {
            conversation.participantKey = participantKey;
            await conversation.save();
        }

        return NextResponse.json({ success: true, conversationId: conversation._id });

    } catch (error: any) {
        if (error?.code === 11000) {
            return NextResponse.json({ message: "Conversation already exists; please retry" }, { status: 409 });
        }
        console.error("Create conversation error:", error);
        return NextResponse.json({ error: "Could not create conversation" }, { status: 500 });
    }
}
