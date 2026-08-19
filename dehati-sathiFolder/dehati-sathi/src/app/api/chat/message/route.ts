import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db";
import Message from "@/app/models/message.model";
import Conversation from "@/app/models/conversation.model";
import { auth } from "@/auth";
import emitEventHandler from "@/lib/emitEventHandler";
import mongoose from "mongoose";

const MESSAGE_TYPES = new Set(["text", "image", "video", "audio", "file"]);

function validHttpsUrl(value: string): boolean {
    try {
        return value.length <= 2048 && new URL(value).protocol === "https:";
    } catch {
        return false;
    }
}

export async function POST(req: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { conversationId, text, type = "text", fileUrl } = await req.json().catch(() => ({}));
        if (typeof conversationId !== "string" || !mongoose.isValidObjectId(conversationId)) {
            return NextResponse.json({ error: "Invalid conversation" }, { status: 400 });
        }
        if (typeof type !== "string" || !MESSAGE_TYPES.has(type)) {
            return NextResponse.json({ error: "Invalid message type" }, { status: 400 });
        }

        const normalizedText = typeof text === "string" ? text.trim() : "";
        if (type === "text" && (normalizedText.length < 1 || normalizedText.length > 4000)) {
            return NextResponse.json({ error: "Message must contain 1 to 4000 characters" }, { status: 400 });
        }
        if (type !== "text" && (typeof fileUrl !== "string" || !validHttpsUrl(fileUrl))) {
            return NextResponse.json({ error: "A valid HTTPS media URL is required" }, { status: 400 });
        }
        if (normalizedText.length > 255 && type !== "text") {
            return NextResponse.json({ error: "Media label is too long" }, { status: 400 });
        }

        await dbConnect();

        const conversation = await Conversation.exists({
            _id: conversationId,
            participants: session.user.id,
        });
        if (!conversation) {
            return NextResponse.json({ error: "Chat not found" }, { status: 404 });
        }

        const newMessage = await Message.create({
            conversationId,
            sender: session.user.id,
            text: normalizedText || (type === "image" ? "Image" : type),
            type,
            fileUrl: type === "text" ? null : fileUrl,
            status: 'sent'
        });

        await Conversation.updateOne({ _id: conversationId, participants: session.user.id }, {
            lastMessage: type === 'text' ? normalizedText : `[${type}]`,
            lastMessageAt: new Date()
        });

        const message = await Message.findById(newMessage._id)
            .populate("sender", "name image")
            .lean();

        await emitEventHandler({
            event: "receive-message",
            room: `chat:${conversationId}`,
            data: message,
        });

        return NextResponse.json({ success: true, message }, { status: 201 });

    } catch (error) {
        console.error("Send message error:", error);
        return NextResponse.json({ error: "Could not send message" }, { status: 500 });
    }
}
