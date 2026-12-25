import { handleInbox } from '../server/inbox.mjs'

export default async function handler(req, res) {
  await handleInbox(req, res)
}
