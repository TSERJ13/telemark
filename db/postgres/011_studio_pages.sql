-- A studio can have a public page: name, city, a few words, its tournaments
-- and results. Hidden until the studio turns it on. Only adds things.
alter table telemark.club
  add column slug text not null unique default 's-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
  add column listed boolean not null default false,
  add column about text check (length(about) <= 1000);
