-- Telemark: adjustments found while moving the app onto this schema.

-- Judge PINs are short tournament codes that must be reprintable on judge
-- cards, so they are stored readable. The table is server-only; guessing is
-- limited by join_code + login_attempt.
alter table telemark.official rename column pin_hash to pin;
alter table telemark.official drop column pin_salt;
alter table telemark.official add constraint official_competition_id_pin_key
  unique (competition_id, pin) deferrable initially deferred;

-- Round kinds the engine also supports.
alter table telemark.round drop constraint round_kind_check;
alter table telemark.round add constraint round_kind_check check (kind in
  ('final','semifinal','quarterfinal','r8','r16','r32','r64','r128',
   'redance','grading','intermediate','qualification'));

-- Which tournament an organizer has open. Separate from competition_id so that
-- deleting a tournament does not sign the organizer out.
alter table telemark.auth_session add column active_competition_id bigint
  references telemark.competition(id) on delete set null;
create index on telemark.auth_session (active_competition_id);

-- Re-importing the same tournament updates it instead of duplicating it.
alter table telemark.competition add constraint competition_organizer_id_src_id_key
  unique (organizer_id, src_id);

-- When judging of a round was last opened; tablets follow the newest one.
alter table telemark.round add column opened_at timestamptz;
