import { createContext, useEffect, useState, type ReactNode } from 'react'
import type { Socket } from 'socket.io-client'
import { socket } from '../api/socket'

export interface SocketContextValue {
  socket: Socket
  isConnected: boolean
  socketId: string | null
}

export const SocketContext = createContext<SocketContextValue | null>(null)

export function SocketProvider({ children }: { children: ReactNode }) {
  const [isConnected, setIsConnected] = useState(socket.connected)
  const [socketId, setSocketId] = useState<string | null>(socket.id || null)

  useEffect(() => {
    function onConnect() {
      setIsConnected(true)
      setSocketId(socket.id || null)
    }

    function onDisconnect() {
      setIsConnected(false)
      setSocketId(null)
    }

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)

    if (socket.connected) {
      onConnect()
    } else if (!socket.active) {
      socket.connect()
    }

    return () => {
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
    }
  }, [])

  return (
    <SocketContext.Provider value={{ socket, isConnected, socketId }}>
      {children}
    </SocketContext.Provider>
  )
}
