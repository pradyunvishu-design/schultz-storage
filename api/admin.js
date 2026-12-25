import { handleAdmin } from '../server/admin.mjs'

export default async function handler(req, res) {
  await handleAdmin(req, res)
}
