import { timingSafeEqual } from 'node:crypto'
import { json, readPayload } from './http.mjs'
import { readOfficeRecords } from './records.mjs'

function tokenMatches(given) {
  const expected = String(process.env['SCHULTZ_INBOX_TOKEN'] || '')
  if (!expected || typeof given !== 'string') return false
  const left = Buffer.from(given)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

export async function handleInbox(req, res) {
  if (req.method !== 'POST') {
    json(res, 405, { error: 'Use POST.' })
    return
  }
  if (!process.env['SCHULTZ_INBOX_TOKEN']) {
    json(res, 503, { error: 'The inbox is not open yet.' })
    return
  }
  let payload
  try {
    payload = await readPayload(req)
  } catch {
    json(res, 400, { error: 'Enter the inbox token.' })
    return
  }
  if (!tokenMatches(payload?.token)) {
    json(res, 401, { error: 'That inbox token did not match.' })
    return
  }
  try {
    json(res, 200, await readOfficeRecords())
  } catch {
    console.error('Could not read the inbox')
    json(res, 500, { error: 'Could not open the inbox.' })
  }
}
