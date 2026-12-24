-- Horaires exceptionnels (remplacent les horaires de la semaine pour une date).
CREATE TABLE "SpecialHours" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "opens" TEXT NOT NULL,
    "closes" TEXT NOT NULL,
    "period" "DayPeriod" NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "SpecialHours_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SpecialHours_restaurantId_date_idx" ON "SpecialHours"("restaurantId", "date");
ALTER TABLE "SpecialHours" ADD CONSTRAINT "SpecialHours_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
