import axios from 'axios'

const SOCKET_SERVER_URL = process.env.SOCKET_SERVER_URL || process.env.NEXT_PUBLIC_SOCKET_SERVER;

interface EmitParams {
    event: string;
    data: any;
    room: string;
}

async function emitEventHandler({ event, data, room }: EmitParams) {
    const internalSecret = process.env.SOCKET_INTERNAL_SECRET;
    if (!SOCKET_SERVER_URL || !internalSecret || internalSecret.length < 32) {
        console.warn("[Socket] Server URL or internal secret is not configured");
        return;
    }

    try {
        await axios.post(`${SOCKET_SERVER_URL}/notify`, {
            event,
            data,
            room,
        }, {
            headers: { Authorization: `Bearer ${internalSecret}` },
            timeout: 3000,
        });
        // console.log(`[Socket] Emitted event: ${event}`);
    } catch (error: any) {
        console.error("[Socket] Emit failed:", error.message);
    }
}

export default emitEventHandler;
