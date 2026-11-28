-- When a user last changed their own password; shown on the profile page. Nullable: unknown for existing accounts.
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);
