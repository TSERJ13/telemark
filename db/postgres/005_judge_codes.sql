-- Judges sign in with one 6-digit code, so it must be unique across tournaments.
alter table telemark.official drop constraint official_competition_id_pin_key;
update telemark.official set pin = null where pin !~ '^\d{6}$';
alter table telemark.official add constraint official_pin_key unique (pin);
