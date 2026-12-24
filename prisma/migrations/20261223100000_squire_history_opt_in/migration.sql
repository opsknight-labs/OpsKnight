-- Keep explicit settings and existing conversations intact.
ALTER TABLE "AiSettings" ALTER COLUMN "squireHistoryEnabled" SET DEFAULT false;
