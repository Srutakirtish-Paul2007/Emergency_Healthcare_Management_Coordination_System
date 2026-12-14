import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv} from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const backend = env.VITE_API_URL || 'http://localhost:8002'

  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': { target: backend, changeOrigin: true },
        '/dashboard': { target: backend, changeOrigin: true },
        '/patient_form_fillup': { target: backend, changeOrigin: true },
        '/socket.io': {
          target: backend,
          ws: true,
          changeOrigin: true,
          configure: (proxy) => {
            proxy.on('error', (err: any) => {
              // Gracefully suppress expected aborted connection errors during restarts or reloads
              if (err.code === 'ECONNABORTED' || err.code === 'ECONNRESET') {
                return
              }
              console.warn('[vite] ws proxy error:', err.message)
            })
          },
        },
      },
    },
  }
})
