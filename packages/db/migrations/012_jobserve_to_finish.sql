-- JobServe: some recruiters want a second form filled in on their own site after JobServe's. Those jobs get their own status.
alter table jobserve_jobs drop constraint if exists jobserve_jobs_status_check;
alter table jobserve_jobs add constraint jobserve_jobs_status_check check (status in
  ('found', 'skipped', 'needs_answer', 'test_ready', 'submitting', 'submitted', 'to_finish', 'unconfirmed', 'rejected', 'error'));
