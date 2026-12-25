-- Dancers register themselves through a link. The organizer chooses what the
-- form asks; a registration becomes an entry at once, numbers are given when
-- registration closes. Only adds things, so the previous version keeps working.
alter table telemark.competition
  add column registration_fields jsonb not null default '{"birth_year":"required","studio":"required"}',
  add column registration_opened_at timestamptz,
  add column registration_list_public boolean not null default false;

-- Who dances in it; null = both.
alter table telemark.category
  add column participants text check (participants in ('solo','couple'));

-- Answers that have no column of their own (birth years, coach, country ...).
alter table telemark.registration
  add column details jsonb not null default '{}';

alter table telemark.login_attempt drop constraint login_attempt_scope_check;
alter table telemark.login_attempt add constraint login_attempt_scope_check
  check (scope in ('organizer','chairman','judge','registration'));
