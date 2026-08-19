import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import Message from "@/app/models/message.model";
import Conversation from "@/app/models/conversation.model";
import { auth } from "@/auth";
import emitEventHandler from "@/lib/emitEventHandler";
import mongoose from "mongoose";

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { messageIds, status } = await req.json().catch(() => ({}));
        if (
            !Array.isArray(messageIds) ||
            messageIds.length < 1 ||
            messageIds.length > 100 ||
            !messageIds.every((id) => typeof id === "string" && mongoose.isValidObjectId(id)) ||
            !["delivered", "seen"].includes(status)
        ) {
            return NextResponse.json({ error: "Invalid status request" }, { status: 400 });
        }

        await dbConnect();

        const conversations = await Conversation.find({ participants: session.user.id })
            .select("_id")
            .lean();
        const conversationIds = conversations.map((conversation) => conversation._id);

        const messages = await Message.find({
            _id: { $in: messageIds },
            conversationId: { $in: conversationIds },
            sender: { $ne: session.user.id },
        })
            .select("_id conversationId")
            .lean();

        if (messages.length === 0) {
            return NextResponse.json({ error: "Messages not found" }, { status: 404 });
        }

        const authorizedIds = messages.map((message) => message._id);
        await Message.updateMany(
            {
                _id: { $in: authorizedIds },
                ...(status === "delivered" ? { status: "sent" } : {}),
            },
            { $set: { status } },
        );

        const messagesByConversation = new Map<string, string[]>();
        for (const message of messages) {
            const conversationId = message.conversationId.toString();
            const ids = messagesByConversation.get(conversationId) ?? [];
            ids.push(message._id.toString());
            messagesByConversation.set(conversationId, ids);
        }
        await Promise.all(Array.from(messagesByConversation, ([conversationId, ids]) =>
            emitEventHandler({
                event: status === "seen" ? "messages-seen" : "messages-delivered",
                room: `chat:${conversationId}`,
                data: { messageIds: ids },
            })
        ));

        return NextResponse.json({ success: true, updated: authorizedIds.length });
    } catch (error) {
        console.error("Message status error:", error);
        return NextResponse.json({ error: "Could not update message status" }, { status: 500 });
    }
}
