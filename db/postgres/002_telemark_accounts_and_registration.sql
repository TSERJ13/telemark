-- Telemark: accounts, shared access, public registration, brute-force limits.

alter table telemark.organizer
  add column email_verified_at timestamptz,
  add column language text not null default 'ka',
  add column is_active boolean not null default true;

-- Email confirmation and password reset links (only the hash is stored).
create table telemark.organizer_token (
  token_hash   text primary key,
  organizer_id bigint not null references telemark.organizer(id) on delete cascade,
  purpose      text not null check (purpose in ('verify_email','reset_password')),
  expires_at   timestamptz not null,
  used_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index on telemark.organizer_token (organizer_id);

-- People who help run a tournament. The owner is competition.organizer_id.
create table telemark.competition_member (
  competition_id bigint not null references telemark.competition(id) on delete cascade,
  organizer_id   bigint not null references telemark.organizer(id) on delete cascade,
  role           text not null check (role in ('admin','scrutineer','viewer')),
  created_at     timestamptz not null default now(),
  primary key (competition_id, organizer_id)
);
create index on telemark.competition_member (organizer_id);

alter table telemark.competition
  add column public_slug text unique check (public_slug ~ '^[a-z0-9-]{3,60}$'),
  add column timezone text not null default 'Asia/Tbilisi',
  add column language text not null default 'ka',
  add column currency text not null default 'GEL',
  add column logo_url text,
  add column results_public boolean not null default false,
  add column registration_open boolean not null default false,
  add column registration_deadline timestamptz,
  add column archived_at timestamptz;

-- Public sign-up form. Becomes an entry only after the organizer approves it.
create table telemark.registration (
  id             bigint generated always as identity primary key,
  competition_id bigint not null references telemark.competition(id) on delete cascade,
  category_id    bigint not null,
  entry_id       bigint references telemark.entry(id) on delete set null,
  name1          text not null check (length(name1) between 1 and 120),
  name2          text check (length(name2) <= 120),
  studio_name    text check (length(studio_name) <= 120),
  contact_phone  text check (length(contact_phone) <= 40),
  contact_email  text check (length(contact_email) <= 200),
  note           text check (length(note) <= 500),
  status         text not null default 'pending'
                 check (status in ('pending','approved','rejected','cancelled')),
  is_paid        boolean not null default false,
  consent_at     timestamptz not null,             -- agreed to data processing
  created_at     timestamptz not null default now(),
  reviewed_at    timestamptz,
  foreign key (category_id, competition_id)
    references telemark.category(id, competition_id) on delete cascade
);
create index on telemark.registration (competition_id, status);
create index on telemark.registration (category_id, competition_id);
create index on telemark.registration (entry_id);

-- Failed logins / PINs, so a 4-digit PIN cannot be guessed. Survives restarts.
create table telemark.login_attempt (
  id           bigint generated always as identity primary key,
  scope        text not null check (scope in ('organizer','chairman','judge')),
  key_hash     text not null,                      -- hashed IP / email / join code
  attempted_at timestamptz not null default now()
);
create index on telemark.login_attempt (scope, key_hash, attempted_at);
create index on telemark.login_attempt (attempted_at);

-- Optional music for a dance (track id from 4andone; no link to its tables).
alter table telemark.round_dance add column music_track_id text;

do $$
declare t text;
begin
  foreach t in array array['organizer_token','competition_member','registration','login_attempt'] loop
    execute format('alter table telemark.%I enable row level security', t);
    execute format('create policy server_only on telemark.%I to telemark_app using (true) with check (true)', t);
  end loop;
end $$;
