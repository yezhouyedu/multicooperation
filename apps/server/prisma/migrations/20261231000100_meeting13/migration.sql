-- AlterTable
ALTER TABLE "public"."ExperimentConfig" ADD COLUMN     "meeting13Policy" JSONB;

-- AlterTable
ALTER TABLE "public"."ExperimentRun" ADD COLUMN     "paperBankHash" TEXT,
ADD COLUMN     "policySnapshot" JSONB;

-- AlterTable


-- AlterTable
ALTER TABLE "public"."SideTaskPlan" ADD COLUMN     "itemCharCount" INTEGER,
ADD COLUMN     "itemSnapshot" JSONB,
ADD COLUMN     "plannedReminderType" TEXT,
ADD COLUMN     "slotRole" TEXT;

-- AlterTable
ALTER TABLE "public"."TaskAssignment" ADD COLUMN     "meeting13Evidence" JSONB;

-- CreateTable
CREATE TABLE "public"."BlockPaper" (
    "runId" TEXT NOT NULL,
    "blockIndex" INTEGER NOT NULL,
    "segmentIndex" INTEGER NOT NULL,
    "seed" TEXT NOT NULL,
    "algorithm" TEXT NOT NULL,
    "bankHash" TEXT NOT NULL,
    "slots" JSONB NOT NULL,
    "digest" TEXT NOT NULL,

    CONSTRAINT "BlockPaper_pkey" PRIMARY KEY ("runId","blockIndex","segmentIndex")
);

-- CreateTable
CREATE TABLE "public"."ReadingCredit" (
    "sessionId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "segmentIndex" INTEGER NOT NULL,
    "epoch" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "creditedMs" INTEGER NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "visible" BOOLEAN NOT NULL,

    CONSTRAINT "ReadingCredit_pkey" PRIMARY KEY ("sessionId","participantId","segmentIndex")
);

-- CreateTable
CREATE TABLE "public"."ResearchReceipt" (
    "sessionId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "segmentIndex" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "clientAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "body" JSONB NOT NULL,

    CONSTRAINT "ResearchReceipt_pkey" PRIMARY KEY ("sessionId","participantId","eventId")
);

-- CreateIndex
CREATE INDEX "ResearchReceipt_sessionId_participantId_segmentIndex_receiv_idx" ON "public"."ResearchReceipt"("sessionId", "participantId", "segmentIndex", "receivedAt");

-- AddForeignKey
ALTER TABLE "public"."BlockPaper" ADD CONSTRAINT "BlockPaper_runId_fkey" FOREIGN KEY ("runId") REFERENCES "public"."ExperimentRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
