ALTER TABLE "ReadingCredit" ADD CONSTRAINT "ReadingCredit_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ResearchReceipt" ADD CONSTRAINT "ResearchReceipt_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
