import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { handleAdmin } from './server/admin.mjs'
import { handleAssistant } from './server/assistant.mjs'
import { handleInbox } from './server/inbox.mjs'
import { handleLeads } from './server/leads.mjs'

const routes = {
  '/api/assistant': handleAssistant,
  '/api/leads': handleLeads,
  '/api/inbox': handleInbox,
  '/api/admin': handleAdmin,
}

function rewriteOfficePages(req) {
  const raw = req.url || '/'
  const path = raw.split('?')[0]
  const query = raw.includes('?') ? raw.slice(raw.indexOf('?')) : ''
  if (path === '/admin' || path === '/admin/') req.url = '/admin.html' + query
}

function assistantApi() {
  const mount = (server) => {
    server.middlewares.use((req, res, next) => {
      rewriteOfficePages(req)
      const path = req.url?.split('?')[0]
      const handle = routes[path]
      if (!handle) {
        next()
        return
      }
      handle(req, res).catch(() => {
        if (!res.headersSent) {
          res.statusCode = 500
          res.end()
        }
      })
    })
  }
  return {
    name: 'assistant-api',
    configureServer: mount,
    configurePreviewServer: mount,
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), assistantApi()],
})
