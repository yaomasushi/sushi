-- Application mobile du restaurant : sessions par jeton et notifications.
ALTER TABLE "Session" ADD COLUMN "platform" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Session" ADD COLUMN "pushToken" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Session" ADD COLUMN "notifyPrefs" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Session" ADD COLUMN "lastSeenAt" TIMESTAMP(3);
