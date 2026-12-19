BEGIN;
-- Old singletons have no live waiting-room evidence. Never infer a heartbeat or participant withdrawal.
INSERT INTO "Admission" ("id","sessionId","participantId","reason","endedAt")
SELECT 'legacy-' || p.id, s.id, p."participantAId", 'legacy', CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
FROM "Session" s JOIN "Pairing" p ON p."sessionId" = s.id
WHERE s.status = 'WAITING' AND p."participantAId" IS NOT NULL AND p."participantBId" IS NULL;
UPDATE "Session" SET status='QUEUE_ENDED' WHERE status='WAITING'
AND id IN (SELECT "sessionId" FROM "Admission" WHERE reason='legacy');
COMMIT;
