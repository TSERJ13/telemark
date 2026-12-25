-- Tournaments made with the simple studio page: one screen for the organizer,
-- judges confirm without a drawn signature.
alter table telemark.competition add column studio_mode boolean not null default false;
