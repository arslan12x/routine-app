ALTER TABLE public."JobApplication" ADD COLUMN IF NOT EXISTS "listingCheckedAt" TIMESTAMP(3);
-- Existing directory contacts had no recorded source. Preserve application and reply history.
UPDATE public."Company" SET "hrEmail" = '' WHERE "hrEmail" <> '';
