import { handleRequest } from '../server/app.js'

// Vercel serverless catch-all for /api/*. The browser never receives server secrets.
export default function handler(req, res) {
  return handleRequest(req, res)
}
