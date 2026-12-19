ALTER TYPE "SessionStatus" ADD VALUE 'QUEUE_ENDED';
CREATE TABLE "QueueRound" (
  "id" TEXT PRIMARY KEY, "number" INTEGER NOT NULL DEFAULT 1
);
INSERT INTO "QueueRound" ("id") VALUES ('default');
CREATE TABLE "Admission" (
  "id" TEXT PRIMARY KEY,
  "sessionId" TEXT NOT NULL REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "participantId" TEXT NOT NULL,
  "round" INTEGER, "runId" TEXT, "mode" TEXT,
  "enteredAt" TIMESTAMP(3), "confirmAt" TIMESTAMP(3), "lastSeenAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3), "reason" TEXT,
  "attempts" INTEGER, "expirations" INTEGER, "tokenHash" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1, "blocked" INTEGER NOT NULL DEFAULT 0, "rejected" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "Admission_sessionId_participantId_key" ON "Admission"("sessionId","participantId");
CREATE UNIQUE INDEX "Admission_one_waiter" ON "Admission"("participantId") WHERE "reason" IS NULL;
CREATE INDEX "Admission_participantId_enteredAt_idx" ON "Admission"("participantId","enteredAt");
CREATE INDEX "Admission_reason_enteredAt_idx" ON "Admission"("reason","enteredAt");
