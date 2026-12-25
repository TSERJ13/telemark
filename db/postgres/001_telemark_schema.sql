-- Telemark: isolated schema for multi-tournament dance scrutineering.
-- Touches nothing in "public". Not exposed through the Supabase REST API:
-- only the Telemark server (role telemark_app) may use it.
create schema telemark;
revoke all on schema telemark from public;

-- Accounts & tournaments ------------------------------------------------
create table telemark.organizer (
  id            bigint generated always as identity primary key,
  email         text not null check (email = lower(email)),
  display_name  text,
  password_hash text not null,
  password_salt text not null,
  created_at    timestamptz not null default now(),
  unique (email)
);

create table telemark.competition (
  id                bigint generated always as identity primary key,
  organizer_id      bigint not null references telemark.organizer(id) on delete restrict,
  src_id            text,
  name              text not null check (btrim(name) <> ''),
  event_date        date,
  location          text,
  organizer_names   text,
  join_code         text not null unique,          -- in the judges' QR code
  status            text not null default 'draft'
                    check (status in ('draft','running','finished')),
  is_locked         integer not null default 0 check (is_locked in (0,1)),
  chairman_pin_hash text,
  chairman_pin_salt text,
  created_at        timestamptz not null default now(),
  synced_at         timestamptz
);
create index on telemark.competition (organizer_id);

create table telemark.category (
  id                 bigint generated always as identity primary key,
  competition_id     bigint not null references telemark.competition(id) on delete cascade,
  src_id             text,
  name               text not null check (btrim(name) <> ''),
  allowed_classes    text,
  min_age            integer not null default 0,
  max_age            integer not null default 99,
  session_number     integer not null default 0,
  session_time       text,
  category_order     integer not null default 0,
  entry_fee          numeric(10,2) not null default 0,
  discipline         text,
  dances             text,
  judging_system     text not null default 'skating',
  chairman_confirmed integer not null default 0 check (chairman_confirmed in (0,1)),
  finals_count       integer not null default 6 check (finals_count between 1 and 12),
  first_round_kind   text,
  status             text not null default 'pending',
  synced_at          timestamptz,
  check (min_age <= max_age),
  unique (competition_id, src_id),
  unique (id, competition_id)
);

create table telemark.official (
  id                 bigint generated always as identity primary key,
  competition_id     bigint not null references telemark.competition(id) on delete cascade,
  src_id             text,
  full_name          text not null,
  role               text not null default 'judge',
  judge_letter       text,
  wdsf_min           text,
  studio_name        text,
  city               text,
  email              text,
  language           text,
  is_chairman        integer not null default 0 check (is_chairman in (0,1)),
  is_sport_inspector integer not null default 0 check (is_sport_inspector in (0,1)),
  pin_hash           text,
  pin_salt           text,
  synced_at          timestamptz,
  unique (competition_id, src_id),
  unique (competition_id, judge_letter) deferrable initially deferred
);

create table telemark.entry (
  id              bigint generated always as identity primary key,
  competition_id  bigint not null references telemark.competition(id) on delete cascade,
  category_id     bigint not null,
  src_id          text,
  start_number    integer check (start_number > 0),
  athlete1_src_id text,
  name1           text not null,
  name1_ka        text,
  athlete2_src_id text,
  name2           text,                             -- null = solo
  name2_ka        text,
  studio_src_id   text,
  studio_name     text,
  is_present      integer not null default 1 check (is_present in (0,1)),
  status          text not null default 'active',
  is_seeded       integer not null default 0 check (is_seeded in (0,1)),
  added_manually  integer not null default 0 check (added_manually in (0,1)),
  final_place     integer,
  grade           text,
  grade_average   double precision,
  disqualified    integer not null default 0 check (disqualified in (0,1)),
  dq_reason       text,
  synced_at       timestamptz,
  unique (competition_id, src_id),
  unique (category_id, start_number) deferrable initially deferred,  -- allows renumbering
  -- an entry can only sit in a category of its own tournament
  foreign key (category_id, competition_id)
    references telemark.category(id, competition_id) on delete cascade
);
create index on telemark.entry (category_id, competition_id);

create table telemark.category_judge (
  category_id bigint not null references telemark.category(id) on delete cascade,
  official_id bigint not null references telemark.official(id) on delete cascade,
  primary key (category_id, official_id)
);
create index on telemark.category_judge (official_id);

-- Rounds, marks, results ------------------------------------------------
create table telemark.round (
  id                   bigint generated always as identity primary key,
  category_id          bigint not null references telemark.category(id) on delete cascade,
  ordinal              integer not null,
  kind                 text not null check (kind in
    ('final','semifinal','quarterfinal','r8','r16','r32','r64','r128','redance')),
  recall_count         integer,
  draw_mode            text not null default 'random_per_dance',
  num_heats            integer not null default 1,
  status               text not null default 'pending',
  active_judges_limit  integer,
  star_couples_enabled integer not null default 0 check (star_couples_enabled in (0,1)),
  created_at           timestamptz not null default now(),
  unique (category_id, ordinal)
);

create table telemark.round_dance (
  id          bigint generated always as identity primary key,
  round_id    bigint not null references telemark.round(id) on delete cascade,
  dance_code  text not null,
  dance_order integer not null,
  unique (round_id, dance_code)
);

create table telemark.heat_entry (
  id             bigint generated always as identity primary key,
  round_dance_id bigint not null references telemark.round_dance(id) on delete cascade,
  entry_id       bigint not null references telemark.entry(id) on delete cascade,
  heat_number    integer not null default 1,
  order_index    integer not null default 0,
  unique (round_dance_id, entry_id)
);
create index on telemark.heat_entry (entry_id);

create table telemark.mark (
  id             bigint generated always as identity primary key,
  round_dance_id bigint not null references telemark.round_dance(id) on delete cascade,
  official_id    bigint not null references telemark.official(id) on delete cascade,
  entry_id       bigint not null references telemark.entry(id) on delete cascade,
  place          integer,
  cross_mark     integer not null default 0,
  is_helpmark    integer not null default 0,
  score_tq       double precision,
  score_mm       double precision,
  score_ps       double precision,
  score_cp       double precision,
  grade_score    double precision,
  confirmed_at   timestamptz,
  unique (round_dance_id, official_id, entry_id)
);
create index on telemark.mark (official_id);
create index on telemark.mark (entry_id);

create table telemark.checksum (
  id             bigint generated always as identity primary key,
  round_dance_id bigint not null references telemark.round_dance(id) on delete cascade,
  official_id    bigint not null references telemark.official(id) on delete cascade,
  value          text not null,
  signed_at      timestamptz,
  signature_blob text,
  unique (round_dance_id, official_id)
);
create index on telemark.checksum (official_id);

create table telemark.recall_result (
  id             bigint generated always as identity primary key,
  round_id       bigint not null references telemark.round(id) on delete cascade,
  entry_id       bigint not null references telemark.entry(id) on delete cascade,
  crosses        integer not null default 0,
  recalled       integer not null default 0,
  borderline_tie integer not null default 0,
  unique (round_id, entry_id)
);
create index on telemark.recall_result (entry_id);

-- "placing" in SQLite; PLACING is a reserved word in Postgres.
create table telemark.category_placing (
  id          bigint generated always as identity primary key,
  category_id bigint not null references telemark.category(id) on delete cascade,
  entry_id    bigint not null references telemark.entry(id) on delete cascade,
  place       integer not null,
  tie         integer not null default 0,
  computed_at timestamptz not null default now(),
  pushed_at   timestamptz,
  unique (category_id, entry_id)
);
create index on telemark.category_placing (entry_id);

create table telemark.criteria (
  id             bigint generated always as identity primary key,
  competition_id bigint not null references telemark.competition(id) on delete cascade,
  name           text not null,
  name_en        text,
  range_min      integer not null default 1,
  range_max      integer not null default 20,
  sort_order     integer not null default 0,
  allow_double   integer not null default 0,
  active         integer not null default 1,
  created_at     timestamptz not null default now(),
  check (range_min < range_max)
);
create index on telemark.criteria (competition_id);

create table telemark.criteria_mark (
  id           bigint generated always as identity primary key,
  category_id  bigint not null references telemark.category(id) on delete cascade,
  official_id  bigint not null references telemark.official(id) on delete cascade,
  entry_id     bigint not null references telemark.entry(id) on delete cascade,
  criterion_id bigint not null references telemark.criteria(id) on delete cascade,
  score        double precision,
  updated_at   timestamptz not null default now(),
  unique (category_id, official_id, entry_id, criterion_id)
);
create index on telemark.criteria_mark (official_id);
create index on telemark.criteria_mark (entry_id);
create index on telemark.criteria_mark (criterion_id);

-- Sessions & audit ------------------------------------------------------
create table telemark.auth_session (
  token_hash     text primary key,                 -- never the raw token
  kind           text not null check (kind in ('organizer','chairman','judge')),
  organizer_id   bigint references telemark.organizer(id) on delete cascade,
  competition_id bigint references telemark.competition(id) on delete cascade,
  official_id    bigint references telemark.official(id) on delete cascade,
  expires_at     timestamptz not null,
  created_at     timestamptz not null default now(),
  check ((kind = 'organizer' and organizer_id is not null)
      or (kind = 'chairman' and competition_id is not null)
      or (kind = 'judge' and competition_id is not null and official_id is not null))
);
create index on telemark.auth_session (organizer_id);
create index on telemark.auth_session (competition_id);
create index on telemark.auth_session (official_id);
create index on telemark.auth_session (expires_at);

create table telemark.audit_log (
  id             bigint generated always as identity primary key,
  competition_id bigint references telemark.competition(id) on delete cascade,
  ts             timestamptz not null default now(),
  actor          text,
  action         text not null,
  detail         jsonb
);
create index on telemark.audit_log (competition_id, ts);

-- Access ----------------------------------------------------------------
-- NOLOGIN until the server is ready; a password is set outside migrations.
create role telemark_app nologin noinherit connection limit 15;
grant telemark_app to postgres;
alter role telemark_app set search_path = telemark;
grant usage on schema telemark to telemark_app;
grant select, insert, update, delete on all tables in schema telemark to telemark_app;
alter default privileges in schema telemark
  grant select, insert, update, delete on tables to telemark_app;

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'telemark' loop
    execute format('alter table telemark.%I enable row level security', t.tablename);
    execute format('create policy server_only on telemark.%I to telemark_app using (true) with check (true)', t.tablename);
  end loop;
end $$;
