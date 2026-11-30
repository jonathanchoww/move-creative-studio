-- Build 02 fix: grant table privileges explicitly.
--
-- This project does not grant table privileges to the API roles by default,
-- so RLS policies alone are not enough: the role also needs the privilege.
-- Signed-in users may SELECT (RLS still limits them to their own row).
-- They get no INSERT, UPDATE or DELETE; profiles are written by triggers.

grant select on table public.profiles to authenticated;
revoke insert, update, delete, truncate on table public.profiles from authenticated;
