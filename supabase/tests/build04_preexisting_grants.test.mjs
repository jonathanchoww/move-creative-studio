// Applies Build 04 to databases that already contain bad grants, as if the
// live project had drifted. Direct grants to PUBLIC/anon/authenticated must
// be cleaned up by the reset; grants inherited through a role membership
// cannot be safely revoked by this migration, so it must abort atomically.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";

const migDir = process.argv[2];
const files = readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
const build04 = files.find((f) => f.includes("roles_and_coach_registry"));
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) pass++; else fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };

async function freshUpToBuild03() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;`);
  for (const f of files.filter((f) => f < build04)) await db.exec(readFileSync(`${migDir}/${f}`, "utf8"));
  return db;
}
const can = async (db, sql) => (await db.query(sql)).rows[0].x;

// Scenario A: direct bad grants -> migration succeeds and removes them all.
{
  const db = await freshUpToBuild03();
  await db.exec(`
    grant insert, update, delete on public.coaches to public;
    grant update (created_at, name) on public.locations to public;
    grant references (full_name) on public.coaches to authenticated;
    grant update (name) on public.assets to authenticated;
    grant select (changes) on public.activity_log to anon;
    grant insert on public.coach_status_history to authenticated;
    grant truncate, trigger on public.profiles to authenticated;`);
  ok("A: bad grants present before migration", await can(db, `select has_table_privilege('anon', 'public.coaches', 'INSERT') x`));
  let error = null;
  try { await db.exec(readFileSync(`${migDir}/${build04}`, "utf8")); } catch (e) { error = e.message; }
  ok("A: migration succeeds (direct grants are reset)", error === null, error ?? "");
  ok("A: PUBLIC table INSERT on coaches removed", !(await can(db, `select has_table_privilege('anon', 'public.coaches', 'INSERT') x`)));
  ok("A: PUBLIC column UPDATE on locations.created_at removed", !(await can(db, `select has_column_privilege('anon', 'public.locations', 'created_at', 'UPDATE') x`)));
  ok("A: authenticated REFERENCES on coaches.full_name removed", !(await can(db, `select has_column_privilege('authenticated', 'public.coaches', 'full_name', 'REFERENCES') x`)));
  ok("A: authenticated UPDATE on assets.name removed", !(await can(db, `select has_column_privilege('authenticated', 'public.assets', 'name', 'UPDATE') x`)));
  ok("A: anon SELECT on activity_log.changes removed", !(await can(db, `select has_column_privilege('anon', 'public.activity_log', 'changes', 'SELECT') x`)));
  ok("A: authenticated INSERT on coach_status_history removed", !(await can(db, `select has_table_privilege('authenticated', 'public.coach_status_history', 'INSERT') x`)));
  ok("A: TRUNCATE/TRIGGER on profiles removed", !(await can(db, `select has_table_privilege('authenticated', 'public.profiles', 'TRUNCATE') or has_table_privilege('authenticated', 'public.profiles', 'TRIGGER') x`)));
  ok("A: intended writes in place", await can(db, `select has_column_privilege('authenticated', 'public.coaches', 'full_name', 'UPDATE') and has_table_privilege('authenticated', 'public.coach_locations', 'DELETE') x`));
}

// Scenario B: grant inherited through a role membership -> abort, nothing applied.
{
  const db = await freshUpToBuild03();
  await db.exec(`
    create role legacy_editor nologin;
    grant insert, update on public.coaches to legacy_editor;
    grant legacy_editor to authenticated;`);
  let error = null;
  try { await db.exec(readFileSync(`${migDir}/${build04}`, "utf8")); } catch (e) { error = e.message; }
  ok("B: migration aborts on inherited grant", /Privilege self-check failed/.test(error ?? ""), (error ?? "no error").slice(0, 140));
  ok("B: error names the inherited privilege", /authenticated has unexpected table-level INSERT on coaches/.test(error ?? ""));
  const roleCol = (await db.query(`select count(*)::int n from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'role'`)).rows[0].n;
  const view = (await db.query(`select to_regclass('public.coach_creative_profiles') is not null x`)).rows[0].x;
  ok("B: atomic rollback (no role column, no view)", roleCol === 0 && view === false);
  ok("B: Build 03 grants untouched by the failed run", await can(db, `select has_table_privilege('authenticated', 'public.coaches', 'SELECT') x`));
  await db.exec(`revoke legacy_editor from authenticated`);
  error = null;
  try { await db.exec(readFileSync(`${migDir}/${build04}`, "utf8")); } catch (e) { error = e.message; }
  ok("B: succeeds once the membership is removed", error === null, error ?? "");
}

// Scenario C: inherited via PUBLIC membership of a predefined-style role.
{
  const db = await freshUpToBuild03();
  await db.exec(`create role reader_all nologin; grant select on public.activity_log to reader_all; grant reader_all to anon;`);
  let error = null;
  try { await db.exec(readFileSync(`${migDir}/${build04}`, "utf8")); } catch (e) { error = e.message; }
  ok("C: anon reading activity_log via membership aborts", /anon has unexpected table-level SELECT on activity_log/.test(error ?? ""), (error ?? "no error").slice(0, 140));
}

// Scenario D: Supabase-style DEFAULT PRIVILEGES in public. New tables, views
// and functions created by Build 04 are auto-granted to the API roles; the
// reset must remove those grants and the self-checks must pass.
{
  const db = await freshUpToBuild03();
  await db.exec(`
    create role service_role nologin;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  let error = null;
  try { await db.exec(readFileSync(`${migDir}/${build04}`, "utf8")); } catch (e) { error = e.message; }
  ok("D: migration succeeds under Supabase-style default privileges", error === null, error ?? "");
  ok("D: new admin-only tables not readable by anon", !(await can(db, `select has_table_privilege('anon', 'public.coach_internal_notes', 'SELECT') or has_table_privilege('anon', 'public.coach_status_change_reasons', 'SELECT') x`)));
  ok("D: new admin-only tables not writable by authenticated beyond intent", !(await can(db, `select has_table_privilege('authenticated', 'public.coach_status_change_reasons', 'INSERT') or has_table_privilege('authenticated', 'public.coach_internal_notes', 'TRUNCATE') x`)));
  ok("D: new view not readable by anon", !(await can(db, `select has_table_privilege('anon', 'public.coach_creative_profiles', 'SELECT') x`)));
  ok("D: new trigger functions not executable by API roles", !(await can(db, `select has_function_privilege('authenticated', 'public.log_coach_internal_notes_activity()', 'EXECUTE') or has_function_privilege('anon', 'public.set_coach_status(uuid, text, text, date)', 'EXECUTE') x`)));
  ok("D: service_role untouched (managed by Supabase)", await can(db, `select has_table_privilege('service_role', 'public.coach_internal_notes', 'SELECT') x`));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
