import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import Message from "@/app/models/message.model";
import Conversation from "@/app/models/conversation.model";
import { auth } from "@/auth";
import mongoose from "mongoose";

export async function GET(
    req: NextRequest, 
    { params }: { params: Promise<{ id: string }> } 
) {
    try {
        const { id: conversationId } = await params;
        const session = await auth();
        if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        if (!mongoose.isValidObjectId(conversationId)) {
            return NextResponse.json({ error: "Invalid conversation" }, { status: 400 });
        }

        await dbConnect();

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: session.user.id,
        })
            .populate("participants", "name image role");

        if (!conversation) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

        const messages = await Message.find({
            conversationId,
            deletedFor: { $ne: session.user.id },
        })
            .sort({ createdAt: -1 })
            .limit(500)
            .populate("sender", "name image")
            .lean();
        messages.reverse();

        // Identify the "Other Person"
        const otherUser = conversation.participants.find(
            (p: any) => p._id.toString() !== session.user.id
        );

        return NextResponse.json({ 
            success: true, 
            messages, 
            chatPartner: otherUser 
        });

    } catch (error) {
        console.error("Chat history error:", error);
        return NextResponse.json({ error: "Could not load chat" }, { status: 500 });
    }
}
