import { handleAssistant } from '../server/assistant.mjs'

export default async function handler(req, res) {
  await handleAssistant(req, res)
}
