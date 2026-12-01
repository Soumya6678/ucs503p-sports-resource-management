-- 004_student_year_levels.sql
-- Year of study: B.Tech years 1–4, plus M.Tech (6) and PhD (7). Year 5 is no longer offered.
-- 5 is deliberately left unused so that an old "year 5" can never be read as M.Tech.
-- Fails (and changes nothing) if any student or audition still uses year 5; fix that data first.

ALTER TABLE student_profiles DROP CONSTRAINT student_profiles_year_check;
ALTER TABLE student_profiles
  ADD CONSTRAINT student_profiles_year_check CHECK (year IN (1, 2, 3, 4, 6, 7));

ALTER TABLE selection_events DROP CONSTRAINT selection_events_eligible_years_check;
ALTER TABLE selection_events
  ADD CONSTRAINT selection_events_eligible_years_check
  CHECK (eligible_years IS NULL OR eligible_years <@ ARRAY[1, 2, 3, 4, 6, 7]::SMALLINT[]);
