-- Plan 04d, D4: every board lane has its own amber and red thresholds, in hours.
-- Placeholders until the client confirms them (plan 04d, open questions). The board falls
-- back to job_board_amber_hours and job_board_red_hours for a lane missing here.

SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000001', true);
--> statement-breakpoint
SELECT set_config('app.reason', 'seed', true);
--> statement-breakpoint
INSERT INTO settings (key, value, effective_from) VALUES
  ('job_board_lane_hours',
   '{"intake": [2, 4], "waiting": [24, 72], "work": [8, 24], "ready": [2, 8]}',
   '2026-01-01 00:00:00+04');
--> statement-breakpoint
SELECT set_config('app.user_id', '', true);
--> statement-breakpoint
SELECT set_config('app.reason', '', true);
