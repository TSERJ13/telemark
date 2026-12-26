-- Crews and groups can take part, not only solo dancers and couples.
-- Only widens a check, so the previous version keeps working.
alter table telemark.category drop constraint category_participants_check;
alter table telemark.category add constraint category_participants_check
  check (participants in ('solo','couple','group'));
