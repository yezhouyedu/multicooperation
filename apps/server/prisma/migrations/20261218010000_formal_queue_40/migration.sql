BEGIN;
ALTER TABLE "ExperimentConfig"
  ALTER COLUMN "sideTaskContinuousIntervalSec" SET DEFAULT 30,
  ALTER COLUMN "sideTaskContinuousJitterSec" SET DEFAULT 5;
UPDATE "ExperimentConfig"
SET "sideTaskContinuousIntervalSec" = 30, "sideTaskContinuousJitterSec" = 5
WHERE id = 'default' AND "workDurationMinutes" = 20
  AND "sideTaskContinuousIntervalSec" = 45 AND "sideTaskContinuousJitterSec" = 15;
COMMIT;
