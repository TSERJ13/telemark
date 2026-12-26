-- The WDSF age group a category is for (public/programme.js); min_age and
-- max_age follow from it. The day is for tournaments that last several days.
-- Only adds things, so the previous version keeps working.
alter table telemark.category
  add column age_group text,
  add column starts_on date;
