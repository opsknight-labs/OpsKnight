-- Disable emergency break-glass access by default for new settings rows.
-- Existing rows keep their explicitly configured organization policy.
ALTER TABLE "SystemSettings" ALTER COLUMN "accessBreakGlassEnabled" SET DEFAULT false;
