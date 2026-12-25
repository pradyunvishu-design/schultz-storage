import { sql } from './db.mjs'

export async function readOfficeRecords() {
  const [leads, chats] = await Promise.all([
    sql('select id, created_at, name, contact, need, details, source from leads order by created_at desc limit 100'),
    sql('select id, created_at, question, answer, reply_source from chat_messages order by created_at desc limit 100'),
  ])
  return { leads, chats }
}
