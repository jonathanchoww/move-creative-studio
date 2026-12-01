-- Tighten profiles privileges to least privilege.
--
-- Supabase's default privileges gave authenticated REFERENCES and TRIGGER on
-- profiles. The app never needs either; signed-in users keep SELECT only
-- (RLS still limits them to their own row). anon already has nothing.

revoke references, trigger on table public.profiles from authenticated;
