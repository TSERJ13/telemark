-- The public calendar: a tournament is in it only when its organizer publishes it.
alter table telemark.competition
  add column listed boolean not null default false,
  add column description text check (length(description) <= 3000);
create index on telemark.competition (event_date) where listed;

-- Tournament codes become five digits, easy to type on a tablet. 7919 has no
-- common factor with 90000, so different ids give different codes.
update telemark.competition set join_code = (10000 + (id * 7919) % 90000)::text;

-- Guesses of a tournament's code are counted like guesses of a PIN.
alter table telemark.login_attempt drop constraint login_attempt_scope_check;
alter table telemark.login_attempt add constraint login_attempt_scope_check
  check (scope in ('organizer','chairman','judge','registration','tournament'));
