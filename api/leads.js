import { handleLeads } from '../server/leads.mjs'

export default async function handler(req, res) {
  await handleLeads(req, res)
}
