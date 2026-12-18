CREATE TABLE "StatPage" (
    "date" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "StatPage_pkey" PRIMARY KEY ("date","path")
);
CREATE TABLE "StatVisitor" (
    "date" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    CONSTRAINT "StatVisitor_pkey" PRIMARY KEY ("date","hash")
);
CREATE TABLE "StatSource" (
    "date" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "StatSource_pkey" PRIMARY KEY ("date","source")
);
