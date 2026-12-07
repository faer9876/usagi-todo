-- Usagi Chat schema (Supabase-compatible reference).
-- Applied equivalently by chat-server (SQLite) when cloud Supabase is unavailable.

create table if not exists profiles (
  id uuid primary key,
  login_id text unique not null,
  display_name text not null,
  created_at timestamptz not null default now()
);

create table if not exists presence (
  user_id uuid primary key references profiles(id) on delete cascade,
  online boolean not null default false,
  last_seen_at timestamptz not null default now()
);

create table if not exists stickers (
  id uuid primary key,
  owner_id uuid not null references profiles(id) on delete cascade,
  label text not null default '',
  storage_path text not null,
  created_at timestamptz not null default now()
);

create table if not exists messages (
  id uuid primary key,
  sender_id uuid not null references profiles(id) on delete cascade,
  body text not null default '',
  kind text not null check (kind in ('text', 'sticker')),
  sticker_id uuid references stickers(id) on delete set null,
  client_msg_id text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (sender_id, client_msg_id)
);

-- Storage bucket: stickers (png/gif/webp/jpeg, max 1MB)
;