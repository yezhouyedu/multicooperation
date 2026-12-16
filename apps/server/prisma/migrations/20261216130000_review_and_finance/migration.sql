ALTER TABLE "TaskAssignment" ADD COLUMN "bAssignedAt" TIMESTAMP(3),
  ADD COLUMN "bReviewCompletedAt" TIMESTAMP(3);
CREATE TABLE "FinanceConfig" (
  "id" TEXT PRIMARY KEY, "enabled" BOOLEAN NOT NULL DEFAULT false,
  "guidance" TEXT NOT NULL, "fields" JSONB NOT NULL, "version" TEXT NOT NULL
);
CREATE TABLE "FinanceIdentity" (
  "id" TEXT PRIMARY KEY, "sessionId" TEXT NOT NULL, "participantId" TEXT NOT NULL,
  "schemaVersion" TEXT NOT NULL, "ciphertext" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "FinanceIdentity_sessionId_participantId_key" ON "FinanceIdentity"("sessionId", "participantId");
CREATE TABLE "FinanceAudit" (
  "id" TEXT PRIMARY KEY, "action" TEXT NOT NULL, "count" INTEGER NOT NULL,
  "digest" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Change only the approved scoring item in the currently selected quiz, never old answers.
UPDATE "QuestionnaireTemplate" q SET "items" = (
  SELECT jsonb_agg(CASE WHEN item->>'id' = 'pq2' AND
    item->>'correctOption' = '每做对一题得1分；做错或不做不得分，也不额外扣分'
    THEN jsonb_set(jsonb_set(item, '{options}',
      (SELECT jsonb_agg(replace(opt, '每做对一题得1分', '每做对一题得0.5分') ORDER BY n)
       FROM jsonb_array_elements_text(item->'options') WITH ORDINALITY x(opt,n))),
      '{correctOption}', to_jsonb(replace(item->>'correctOption','每做对一题得1分','每做对一题得0.5分')))
    ELSE item END ORDER BY pos)
  FROM jsonb_array_elements(q."items") WITH ORDINALITY a(item,pos)
), "updatedAt" = CURRENT_TIMESTAMP
WHERE q.id = (SELECT "practiceQuizTemplateId" FROM "ExperimentConfig" WHERE id='default')
  AND q."items" @> '[{"id":"pq2","correctOption":"每做对一题得1分；做错或不做不得分，也不额外扣分"}]'::jsonb;
