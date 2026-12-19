CREATE TABLE "GreekClip" (
 "shop" TEXT NOT NULL, "phrase" TEXT NOT NULL, "pronunciation" TEXT NOT NULL,
 "audio" BYTEA, "state" TEXT NOT NULL, "updated" TIMESTAMP(3) NOT NULL,
 PRIMARY KEY ("shop","phrase")
);
