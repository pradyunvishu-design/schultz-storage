create table if not exists leads (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  name text not null,
  contact text not null,
  need text not null,
  details text,
  source text,
  page text
);

create table if not exists chat_messages (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  question text not null,
  answer text not null,
  reply_source text
);

create index if not exists leads_created_at_idx on leads (created_at desc);
create index if not exists chat_messages_created_at_idx on chat_messages (created_at desc);
