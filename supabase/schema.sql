-- ============================================================================
-- 八重山生き物図鑑 v0.2 — Supabase (PostgreSQL) スキーマ定義
-- DB: Supabase PostgreSQL
-- メディア保存先: 初期は Google Drive (storage_provider = 'google_drive')
--                 将来的に Supabase Storage ('supabase') へ移行可能な設計
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. 生き物マスタテーブル
create table if not exists public.species (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  reading text default '',
  local_name text default '',
  realm text not null check (realm in ('marine', 'terrestrial')),
  category text not null,
  common_category text not null default '',
  habitat_places text[] not null default '{}',
  marine_zone text check (marine_zone is null or marine_zone in ('プランクトン', 'ネクトン', 'ベントス')),
  size text not null default '',

  -- 生物学的なグループ（6段階の分類階級）
  tax_kingdom text default '',
  tax_phylum text default '',
  tax_class text default '',
  tax_order text default '',
  tax_family text default '',
  tax_genus text default '',

  scientific_name text default '',
  -- 例: [{"country":"アメリカ・イギリス","language":"英語","langCode":"en-US","name":"Reef Manta Ray"}]
  foreign_names jsonb not null default '[]'::jsonb,

  basic_info text default '',
  etymology text default '',
  habitat text default '',
  ecology text default '',
  caution text default '',
  status_flags text[] not null default '{}',
  rarity smallint not null default 0 check (rarity >= 0 and rarity <= 5),
  tags text[] not null default '{}',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 既存DB向け：生息場所（複数登録可）・保護/注意バッジ・5段階レア度カラム追加
alter table public.species add column if not exists habitat_places text[] not null default '{}';
alter table public.species add column if not exists status_flags text[] not null default '{}';
alter table public.species add column if not exists rarity smallint not null default 0;

-- 2. 写真・動画メディアテーブル（複数添付 & サムネイル選択 & Google Drive -> Supabase移行対応）
create table if not exists public.species_media (
  id uuid primary key default gen_random_uuid(),
  species_id uuid not null references public.species(id) on delete cascade,
  media_type text not null check (media_type in ('image', 'video')),
  storage_provider text not null default 'google_drive'
    check (storage_provider in ('google_drive', 'supabase', 'url', 'local')),
  provider_file_id text,           -- Google Drive fileId または Supabase Storage object path
  url text not null,               -- 表示・再生用URL
  caption text default '',
  is_thumbnail boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- 3. コメント・観察メモテーブル
create table if not exists public.species_comments (
  id uuid primary key default gen_random_uuid(),
  species_id uuid not null references public.species(id) on delete cascade,
  author text not null default '探検家',
  spot text default '',
  location_name text default '',
  lat double precision,
  lng double precision,
  map_url text default '',
  media jsonb not null default '[]'::jsonb,
  body text not null,
  created_at timestamptz not null default now()
);

alter table public.species_comments add column if not exists location_name text default '';
alter table public.species_comments add column if not exists lat double precision;
alter table public.species_comments add column if not exists lng double precision;
alter table public.species_comments add column if not exists map_url text default '';
alter table public.species_comments add column if not exists media jsonb not null default '[]'::jsonb;

-- インデックス（種類・分類・形・生息場所・生物学的グループ各段階・タグの高速絞り込み）
create index if not exists idx_species_realm_category on public.species (realm, category);
create index if not exists idx_species_common_category on public.species (common_category);
create index if not exists idx_species_habitat_places_gin on public.species using gin (habitat_places);
create index if not exists idx_species_status_flags_gin on public.species using gin (status_flags);
create index if not exists idx_species_rarity on public.species (rarity);
create index if not exists idx_species_marine_zone on public.species (marine_zone);
create index if not exists idx_species_tax_kingdom on public.species (tax_kingdom);
create index if not exists idx_species_tax_phylum on public.species (tax_phylum);
create index if not exists idx_species_tax_class on public.species (tax_class);
create index if not exists idx_species_tax_order on public.species (tax_order);
create index if not exists idx_species_tax_family on public.species (tax_family);
create index if not exists idx_species_tax_genus on public.species (tax_genus);
create index if not exists idx_species_tags_gin on public.species using gin (tags);
create index if not exists idx_media_species_id on public.species_media (species_id, sort_order);
create index if not exists idx_comments_species_id on public.species_comments (species_id, created_at desc);

-- 1つの生き物につきサムネイルは最大1件に保つ部分ユニークインデックス
create unique index if not exists idx_media_single_thumbnail
  on public.species_media (species_id)
  where is_thumbnail = true;

-- updated_at 自動更新トリガー
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_species_updated_at on public.species;
create trigger trg_species_updated_at
  before update on public.species
  for each row execute function public.set_updated_at();

-- 4. 図鑑アプリ共通設定テーブル（種類・生息場所・形プリセット & カテゴリサムネイルのクラウド同期）
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_app_settings_updated_at on public.app_settings;
create trigger trg_app_settings_updated_at
  before update on public.app_settings
  for each row execute function public.set_updated_at();

-- Row Level Security（必要に応じて認証ルールを調整してください）
alter table public.species enable row level security;
alter table public.species_media enable row level security;
alter table public.species_comments enable row level security;
alter table public.app_settings enable row level security;

-- 初期運用用ポリシー（再実行してもエラーにならないよう既存ポリシーを削除してから作成）
drop policy if exists "species_public_all" on public.species;
drop policy if exists "species_media_public_all" on public.species_media;
drop policy if exists "species_comments_public_all" on public.species_comments;
drop policy if exists "app_settings_public_all" on public.app_settings;

create policy "species_public_all" on public.species for all using (true) with check (true);
create policy "species_media_public_all" on public.species_media for all using (true) with check (true);
create policy "species_comments_public_all" on public.species_comments for all using (true) with check (true);
create policy "app_settings_public_all" on public.app_settings for all using (true) with check (true);

-- PostgREST (anon / authenticated) へのテーブル権限付与とスキーマキャッシュ即時リロード
grant usage on schema public to anon, authenticated;
grant all on table public.species, public.species_media, public.species_comments, public.app_settings to anon, authenticated;

-- 5. ユーザーアカウント・自動ログインセッション・お気に入りフォルダテーブル
--    （パスワードハッシュ・メールアドレス・セッショントークン保護のため、
--     直接 PostgREST 公開はせず user-auth Edge Function 経由でのみ操作）
create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  email text not null,
  birth_date date,
  avatar_url text default '',
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.app_users add column if not exists birth_date date;
alter table public.app_users add column if not exists avatar_url text default '';

create unique index if not exists idx_app_users_username_lower on public.app_users (lower(username));
create unique index if not exists idx_app_users_email_lower on public.app_users (lower(email));

drop trigger if exists trg_app_users_updated_at on public.app_users;
create trigger trg_app_users_updated_at
  before update on public.app_users
  for each row execute function public.set_updated_at();

create table if not exists public.app_user_sessions (
  token_hash text primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '180 days'),
  created_at timestamptz not null default now()
);

create index if not exists idx_app_user_sessions_user_id on public.app_user_sessions (user_id);
create index if not exists idx_app_user_sessions_expires on public.app_user_sessions (expires_at);

create table if not exists public.user_favorite_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  name text not null,
  species_ids text[] not null default '{}',
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_fav_folders_user_order on public.user_favorite_folders (user_id, sort_order);

drop trigger if exists trg_user_fav_folders_updated_at on public.user_favorite_folders;
create trigger trg_user_fav_folders_updated_at
  before update on public.user_favorite_folders
  for each row execute function public.set_updated_at();

create table if not exists public.species_likes (
  species_id text not null,
  user_id uuid not null references public.app_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (species_id, user_id)
);

create index if not exists idx_species_likes_species on public.species_likes (species_id);
create index if not exists idx_species_likes_user on public.species_likes (user_id);

create table if not exists public.user_diaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  title text not null,
  diary_date date not null default current_date,
  weather text not null default '',
  location text not null default '',
  species_id text not null default '',
  species_name text not null default '',
  body text not null default '',
  photos jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_diaries_user_date on public.user_diaries (user_id, diary_date desc, created_at desc);

drop trigger if exists trg_user_diaries_updated_at on public.user_diaries;
create trigger trg_user_diaries_updated_at
  before update on public.user_diaries
  for each row execute function public.set_updated_at();

alter table public.app_users enable row level security;
alter table public.app_user_sessions enable row level security;
alter table public.user_favorite_folders enable row level security;
alter table public.species_likes enable row level security;
alter table public.user_diaries enable row level security;

revoke all on table public.app_users, public.app_user_sessions, public.user_favorite_folders, public.species_likes, public.user_diaries from anon, authenticated;

notify pgrst, 'reload schema';

-- 将来の Supabase Storage 移行用バケット定義（必要に応じて有効化）
-- insert into storage.buckets (id, name, public)
-- values ('yaeyama-media', 'yaeyama-media', true)
-- on conflict (id) do nothing;
