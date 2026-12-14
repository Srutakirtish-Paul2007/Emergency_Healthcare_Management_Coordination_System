import { io, Socket } from 'socket.io-client'

/**
 * Resolves the Socket.IO server target URL.
 * In development, Vite's reverse proxy (/socket.io) forwards the connection
 * to the backend server (http://localhost:8002) as same-origin, avoiding
 * browser CORS restrictions without requiring any modifications to backend code.
 * In production or custom environments, VITE_SOCKET_URL or VITE_API_URL can be configured.
 */
const resolveSocketUrl = (): string => {
  if (import.meta.env.VITE_SOCKET_URL) {
    return import.meta.env.VITE_SOCKET_URL
  }
  return import.meta.env.VITE_API_URL || 'http://localhost:8002'
}

export const socket: Socket = io(resolveSocketUrl(), {
  autoConnect: true,
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  timeout: 20000,
})

if (import.meta.env.DEV) {
  socket.on('connect', () => {
    console.log('[WebSocket] Successfully connected to server. Socket ID:', socket.id)
  })

  socket.on('connect_error', (error) => {
    console.warn('[WebSocket] Connection error:', error.message)
  })

  socket.on('disconnect', (reason) => {
    console.log('[WebSocket] Disconnected from server:', reason)
  })
}
