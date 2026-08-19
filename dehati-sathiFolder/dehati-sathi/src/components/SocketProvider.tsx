'use client'
import { useSession } from 'next-auth/react'
import React, { createContext, useContext, useEffect, useState } from 'react'
import { io, Socket } from 'socket.io-client'

interface SocketContextType {
    socket: Socket | null;
    isConnected: boolean;
}

const SocketContext = createContext<SocketContextType>({ socket: null, isConnected: false });

export const useSocket = () => {
    return useContext(SocketContext);
}

export const SocketProvider = ({ children }: { children: React.ReactNode }) => {
    const [socket, setSocket] = useState<Socket | null>(null);
    const [isConnected, setIsConnected] = useState(false);
    const { data: session } = useSession();

    useEffect(() => {
        if (!session?.user?.id) return;

        let socketInstance: Socket | null = null;
        let cancelled = false;

        const connect = async () => {
            try {
                const response = await fetch('/api/socket/connect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({}),
                });
                if (!response.ok) return;
                const { token } = await response.json();
                if (cancelled || typeof token !== 'string') return;

                socketInstance = io(process.env.NEXT_PUBLIC_SOCKET_SERVER || "http://localhost:5000", {
                    transports: ['websocket'],
                    auth: { token },
                });
                socketInstance.on('connect', () => setIsConnected(true));
                socketInstance.on('disconnect', () => setIsConnected(false));
                setSocket(socketInstance);
            } catch (error) {
                console.error('Realtime connection failed', error);
            }
        };

        void connect();

        return () => {
            cancelled = true;
            socketInstance?.disconnect();
            setSocket(null);
            setIsConnected(false);
        }
    }, [session?.user?.id]);

    return (
        <SocketContext.Provider value={{ socket, isConnected }}>
            {children}
        </SocketContext.Provider>
    )
}
