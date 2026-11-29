-- Guru database schema. Run this ONCE in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to re-run: every statement uses "if not exists" / "or replace".

create extension if not exists vector;

-- ---------- Chat history ----------
create table if not exists chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New chat',
  board text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists messages (
  id bigint generated always as identity primary key,
  chat_id uuid not null references chats(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_chat_idx on messages (chat_id, id);
create index if not exists chats_user_idx on chats (user_id, updated_at desc);

-- ---------- Daily usage (per student) ----------
create table if not exists usage_daily (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);

-- ---------- NCERT chunks for search (RAG) ----------
-- 768 = embedding size we ask Gemini for (gemini-embedding-001).
create table if not exists ncert_chunks (
  id bigint generated always as identity primary key,
  subject text not null,          -- physics | chemistry | botany | zoology | maths
  class_level int not null,       -- 11 or 12
  chapter text not null,
  source text not null,           -- file name the text came from
  page int,
  content text not null,
  embedding vector(768) not null
);
create index if not exists ncert_embedding_idx on ncert_chunks using hnsw (embedding vector_cosine_ops);

-- ---------- Row Level Security ----------
-- Students can READ and DELETE only their own chats. All writes come from our server
-- (service role key bypasses RLS), so there are no insert/update policies for students.
alter table chats enable row level security;
alter table messages enable row level security;
alter table usage_daily enable row level security;
alter table ncert_chunks enable row level security;   -- no policies: only the server can touch it

drop policy if exists "own chats read" on chats;
create policy "own chats read" on chats for select using (auth.uid() = user_id);
drop policy if exists "own chats delete" on chats;
create policy "own chats delete" on chats for delete using (auth.uid() = user_id);

drop policy if exists "own messages read" on messages;
create policy "own messages read" on messages for select using (auth.uid() = user_id);

drop policy if exists "own usage read" on usage_daily;
create policy "own usage read" on usage_daily for select using (auth.uid() = user_id);

-- ---------- Functions (server only) ----------
-- Adds 1 to today's count (India time) and returns the new total.
create or replace function increment_usage(p_user uuid)
returns int language sql security definer set search_path = public as $$
  insert into usage_daily (user_id, day, count)
  values (p_user, (now() at time zone 'Asia/Kolkata')::date, 1)
  on conflict (user_id, day) do update set count = usage_daily.count + 1
  returning count;
$$;

-- Finds the NCERT chunks closest in meaning to a question embedding.
create or replace function match_ncert_chunks(
  query_embedding vector(768),
  match_count int default 4,
  filter_subject text default null,
  filter_class int default null
)
returns table (id bigint, subject text, class_level int, chapter text, page int, content text, similarity float)
language sql stable set search_path = public as $$
  select c.id, c.subject, c.class_level, c.chapter, c.page, c.content,
         1 - (c.embedding <=> query_embedding) as similarity
  from ncert_chunks c
  where (filter_subject is null or c.subject = filter_subject)
    and (filter_class is null or c.class_level = filter_class)
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

-- Students (anon / logged-in browser keys) must not call these directly.
revoke execute on function increment_usage(uuid) from public, anon, authenticated;
revoke execute on function match_ncert_chunks(vector, int, text, int) from public, anon, authenticated;
