CREATE TABLE "AiProfile" (
  "id" TEXT PRIMARY KEY,
  "settings" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "AiSettings" ALTER COLUMN "basicModel" SET DEFAULT 'deepseek-flash',
  ALTER COLUMN "advancedModel" SET DEFAULT 'deepseek-flash';
ALTER TABLE "AiMessageLog" ADD COLUMN "inference" JSONB,
  ADD COLUMN "firstVisibleLatencyMs" INTEGER, ADD COLUMN "renderLatencyMs" INTEGER;
CREATE INDEX "AiMessageLog_requestId_participantId_messageRole_idx"
  ON "AiMessageLog"("requestId","participantId","messageRole");
