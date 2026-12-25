import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleAdmin } from './admin.mjs'
import { handleAssistant } from './assistant.mjs'
import { handleInbox } from './inbox.mjs'
import { handleLeads } from './leads.mjs'

const root = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '0.0.0.0'

const types = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
}

function safeFile(urlPath) {
  let decoded
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0])
  } catch {
    return null
  }
  const relative = normalize(decoded).replace(/^[/\\]+/, '')
  const full = resolve(root, relative)
  if (full !== root && !full.startsWith(root + sep)) return null
  return full
}

function sendFile(res, file) {
  const type = types[extname(file)] || 'application/octet-stream'
  res.statusCode = 200
  res.setHeader('Content-Type', type)
  createReadStream(file).pipe(res)
}

const server = createServer(async (req, res) => {
  const path = req.url?.split('?')[0] || '/'
  if (path === '/api/assistant') {
    await handleAssistant(req, res)
    return
  }
  if (path === '/api/leads') {
    await handleLeads(req, res)
    return
  }
  if (path === '/api/inbox') {
    await handleInbox(req, res)
    return
  }
  if (path === '/api/admin') {
    await handleAdmin(req, res)
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.end()
    return
  }

  const requested =
    path === '/'
      ? join(root, 'index.html')
      : path === '/inbox'
        ? join(root, 'inbox.html')
        : path === '/admin' || path === '/admin/'
          ? join(root, 'admin.html')
          : safeFile(path)
  const exists = requested && existsSync(requested) && statSync(requested).isFile()
  if (!exists && extname(path)) {
    res.statusCode = 404
    res.end()
    return
  }
  const file = exists ? requested : join(root, 'index.html')
  if (req.method === 'HEAD') {
    res.statusCode = 200
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
    res.end()
    return
  }
  sendFile(res, file)
})

server.listen(port, host, () => {
  console.log(`Schultz Storage listening on http://${host}:${port}`)
})
