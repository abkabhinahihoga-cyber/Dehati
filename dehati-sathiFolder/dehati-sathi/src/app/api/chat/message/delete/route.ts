import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import Message from "@/app/models/message.model";
import Conversation from "@/app/models/conversation.model";
import { auth } from "@/auth"; 
import emitEventHandler from "@/lib/emitEventHandler";
import mongoose from "mongoose";

export async function POST(req: NextRequest) {
    try {
        const { messageId, type } = await req.json().catch(() => ({}));
        const session = await auth();
        if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        if (
            typeof messageId !== "string" ||
            !mongoose.isValidObjectId(messageId) ||
            !["me", "everyone"].includes(type)
        ) {
            return NextResponse.json({ error: "Invalid delete request" }, { status: 400 });
        }

        await dbConnect();

        const msg = await Message.findById(messageId).select("sender conversationId");
        if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });

        const isParticipant = await Conversation.exists({
            _id: msg.conversationId,
            participants: session.user.id,
        });
        if (!isParticipant) return NextResponse.json({ error: "Message not found" }, { status: 404 });

        if (type === 'everyone') {
            if (msg.sender.toString() !== session.user.id) {
                return NextResponse.json({ error: "Not allowed" }, { status: 403 });
            }
            
            await Message.updateOne({ _id: messageId, sender: session.user.id }, {
                isDeleted: true, 
                text: "This message was deleted", 
                type: 'text', 
                fileUrl: null 
            });

            await emitEventHandler({
                event: "message-deleted",
                room: `chat:${msg.conversationId.toString()}`,
                data: { messageId },
            });
        } else {
            await Message.updateOne(
                { _id: messageId },
                { $addToSet: { deletedFor: session.user.id } },
            );
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Delete message error:", error);
        return NextResponse.json({ error: "Could not delete message" }, { status: 500 });
    }
}
