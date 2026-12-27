-- A dance studio keeps its dancers in its account and enters them into any
-- tournament from that list. Only adds things, so the previous version keeps working.
create table telemark.club (
  organizer_id bigint primary key references telemark.organizer(id) on delete cascade,
  name         text not null check (length(name) between 1 and 120),
  city         text check (length(city) <= 60),
  country      text check (length(country) <= 60),
  coach        text check (length(coach) <= 120),
  phone        text check (length(phone) <= 40),
  email        text check (length(email) <= 200),
  created_at   timestamptz not null default now()
);

create table telemark.club_dancer (
  id           bigint generated always as identity primary key,
  organizer_id bigint not null references telemark.club(organizer_id) on delete cascade,
  first_name   text not null check (length(first_name) between 1 and 50),
  last_name    text not null check (length(last_name) between 1 and 50),
  birth_year   integer check (birth_year between 1900 and 2100),
  licence      text check (length(licence) <= 40),
  class        text check (length(class) <= 40),
  partner_id   bigint references telemark.club_dancer(id) on delete set null, -- danced with last time
  created_at   timestamptz not null default now()
);
create index on telemark.club_dancer (organizer_id);
create index on telemark.club_dancer (partner_id);

-- Which studio sent it, and who dances; empty when it came from the open form.
alter table telemark.registration
  add column club_id bigint references telemark.club(organizer_id) on delete set null,
  add column dancer1_id bigint references telemark.club_dancer(id) on delete set null,
  add column dancer2_id bigint references telemark.club_dancer(id) on delete set null;
create index on telemark.registration (club_id);
create index on telemark.registration (dancer1_id);
create index on telemark.registration (dancer2_id);

alter table telemark.club enable row level security;
alter table telemark.club_dancer enable row level security;
create policy server_only on telemark.club to telemark_app using (true) with check (true);
create policy server_only on telemark.club_dancer to telemark_app using (true) with check (true);
