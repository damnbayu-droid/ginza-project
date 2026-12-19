-- Email Master: kotak surat @mongondowpedia.com di Admin Dashboard.
-- Masuk : Cloudflare Email Routing -> Email Worker (cloudflare/email-worker)
--         -> diteruskan ke owner/admin + POST /api/email/inbound (disimpan di sini).
-- Keluar: Resend (app/api/admin/email/send) + status dari webhook Resend.
-- Semua akses lewat service-role (supabaseAdmin) di Route Handler admin;
-- RLS aktif TANPA policy -> anon/authenticated tidak bisa membaca apa pun.

create table if not exists public.email_messages (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('inbound', 'outbound')),
  folder text not null default 'inbox'
    check (folder in ('inbox', 'sent', 'drafts', 'scheduled', 'archive', 'spam', 'trash')),
  previous_folder text,
  source text not null default 'email' check (source in ('email', 'contact_form', 'composer')),
  mailbox text,                                  -- alamat @mongondowpedia.com terkait
  message_id text,                               -- header Message-ID (tanpa < >)
  in_reply_to text,
  references_ids text[] not null default '{}',
  thread_id text not null,
  from_address text not null default '',
  from_name text,
  to_addresses jsonb not null default '[]'::jsonb,   -- [{ address, name }]
  cc_addresses jsonb not null default '[]'::jsonb,
  bcc_addresses jsonb not null default '[]'::jsonb,
  reply_to jsonb not null default '[]'::jsonb,
  subject text not null default '',
  snippet text not null default '',
  text_body text,
  html_body text,
  headers jsonb,
  attachments jsonb not null default '[]'::jsonb,    -- [{ filename, contentType, size, path, contentId, inline }]
  labels text[] not null default '{}',
  is_read boolean not null default false,
  is_starred boolean not null default false,
  forwarded_to text[] not null default '{}',
  forward_status text,                           -- ok | partial | backup_sent | failed | skipped
  delivery_status text,                          -- draft | scheduled | sent | delivered | opened | clicked | bounced | ...
  delivery_events jsonb not null default '[]'::jsonb,
  resend_id text,
  scheduled_at timestamptz,
  sent_by text,
  raw_size integer,
  truncated boolean not null default false,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(subject, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(from_name, '') || ' ' || coalesce(from_address, '') || ' ' || coalesce(mailbox, '')), 'B') ||
    setweight(to_tsvector('simple', left(coalesce(text_body, ''), 20000)), 'C')
  ) stored
);

create index if not exists email_messages_folder_idx on public.email_messages (folder, received_at desc);
create index if not exists email_messages_thread_idx on public.email_messages (thread_id, received_at);
create index if not exists email_messages_resend_idx on public.email_messages (resend_id) where resend_id is not null;
create index if not exists email_messages_msgid_idx on public.email_messages (message_id) where message_id is not null;
create unique index if not exists email_messages_inbound_dedupe_uidx
  on public.email_messages (message_id) where direction = 'inbound' and message_id is not null;
create index if not exists email_messages_search_idx on public.email_messages using gin (search);

drop trigger if exists trg_email_messages_updated_at on public.email_messages;
create trigger trg_email_messages_updated_at
  before update on public.email_messages
  for each row execute function public.set_updated_at();

alter table public.email_messages enable row level security;

-- Pengaturan (tanda tangan, alias pengirim, nama tampilan) -- key/value
create table if not exists public.email_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.email_settings enable row level security;

-- Template / balasan cepat
create table if not exists public.email_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  subject text not null default '',
  body_html text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists trg_email_templates_updated_at on public.email_templates;
create trigger trg_email_templates_updated_at
  before update on public.email_templates
  for each row execute function public.set_updated_at();
alter table public.email_templates enable row level security;

-- Lampiran email: bucket PRIVAT (diakses via signed URL berumur pendek)
insert into storage.buckets (id, name, public, file_size_limit)
values ('email-attachments', 'email-attachments', false, 26214400)
on conflict (id) do nothing;
