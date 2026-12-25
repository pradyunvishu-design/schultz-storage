import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/*
 * Runs the same server/app.js handler locally that Vercel runs in production.
 * This lets `/api/*`, the admin UI, and the public site be developed together.
 */
function schultzApi(env) {
  const attach = (middlewares) => {
    middlewares.use(async (req, res, next) => {
      if (!req.url || !req.url.startsWith('/api/')) return next()
      try {
        const { handleRequest } = await import('./server/app.js')
        await handleRequest(req, res, env)
      } catch {
        if (!res.headersSent) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
        }
        res.end(JSON.stringify({ error: 'server_error', message: 'Local API error' }))
      }
    })
  }
  return {
    name: 'schultz-local-api',
    configureServer(server) {
      attach(server.middlewares)
    },
    configurePreviewServer(server) {
      attach(server.middlewares)
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    schultzApi({ ...loadEnv(mode, process.cwd(), ''), ...process.env }),
  ],
}))
