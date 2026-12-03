import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";

const migDir = process.argv[2];
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) pass++; else fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
const q = async (sql, params) => (await db.query(sql, params)).rows;
const expectError = async (name, sql, match) => {
  try { await db.exec(sql); ok(name, false, "(no error)"); }
  catch (e) { ok(name, !match || match.test(e.message), match && !match.test(e.message) ? `(got: ${e.message})` : ""); }
};

// --- Minimal stand-in for Supabase's auth schema and API roles ---
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`);
const U1 = "11111111-1111-1111-1111-111111111111", U2 = "22222222-2222-2222-2222-222222222222";
await db.exec(`insert into auth.users (id, email) values ('${U1}', 'one@example.test');`);

for (const f of readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
  await db.exec(readFileSync(`${migDir}/${f}`, "utf8"));
  console.log(`applied ${f}`);
}
await db.exec(`insert into auth.users (id, email) values ('${U2}', 'two@example.test');`);
ok("profiles: trigger creates profile for new user", (await q(`select count(*)::int n from public.profiles`))[0].n === 2);

// --- Integrity (as owner) ---
const asUser = (sub) => db.exec(`select set_config('request.jwt.claims', '{"sub":"${sub}"}', false)`);
await asUser(U1);
const [kl] = await q(`insert into public.locations (name, country_code, city) values ('MOVE Bangsar', 'MY', 'Kuala Lumpur') returning id`);
const [bkk] = await q(`insert into public.locations (name, country_code, city, address) values ('MOVE Sukhumvit', 'TH', 'Bangkok', '1 Sukhumvit Rd') returning id`);
ok("locations: MY and TH rows created", !!kl.id && !!bkk.id);
await expectError("locations: duplicate name in same country rejected (case-insensitive)", `insert into public.locations (name, country_code, city) values ('move bangsar', 'MY', 'KL')`, /duplicate key/);
await db.exec(`insert into public.locations (name, country_code, city) values ('MOVE Bangsar', 'TH', 'Bangkok')`);
ok("locations: same name allowed in another country", true);
await expectError("locations: invalid country code rejected", `insert into public.locations (name, country_code, city) values ('X', 'Malaysia', 'KL')`, /check constraint/);
await expectError("locations: invalid status rejected", `insert into public.locations (name, country_code, city, status) values ('Y', 'MY', 'KL', 'closed')`, /check constraint/);
await expectError("locations: blank name rejected", `insert into public.locations (name, country_code, city) values ('   ', 'MY', 'KL')`, /check constraint/);

const [coach] = await q(`insert into public.coaches (full_name) values ('Test Coach') returning id, status`);
ok("coaches: defaults to active", coach.status === "active");
await db.exec(`insert into public.coach_locations (coach_id, location_id) values ('${coach.id}', '${kl.id}'), ('${coach.id}', '${bkk.id}')`);
ok("coach_locations: coach linked to two locations", (await q(`select count(*)::int n from public.coach_locations where coach_id = $1`, [coach.id]))[0].n === 2);
await expectError("coach_locations: duplicate link rejected", `insert into public.coach_locations (coach_id, location_id) values ('${coach.id}', '${kl.id}')`, /duplicate key/);
await expectError("coaches: invalid status rejected", `update public.coaches set status = 'retired' where id = '${coach.id}'`, /check constraint/);

let h = await q(`select status, changed_by from public.coach_status_history where coach_id = $1 order by effective_from`, [coach.id]);
ok("history: creation recorded as active, with actor", h.length === 1 && h[0].status === "active" && h[0].changed_by === U1);
const [{ t_active }] = await q(`select clock_timestamp() as t_active`);
await db.exec(`update public.coaches set bio = 'Strength coach' where id = '${coach.id}'`);
ok("history: non-status update adds no history row", (await q(`select count(*)::int n from public.coach_status_history where coach_id = $1`, [coach.id]))[0].n === 1);
await db.exec(`update public.coaches set status = 'inactive' where id = '${coach.id}'`);
h = await q(`select status from public.coach_status_history where coach_id = $1 order by effective_from, sequence`, [coach.id]);
ok("history: deactivation recorded", h.length === 2 && h[1].status === "inactive");
await db.exec(`begin; update public.coaches set status = 'active' where id = '${coach.id}'; update public.coaches set status = 'inactive' where id = '${coach.id}'; commit;`);
h = await q(`select status, effective_from from public.coach_status_history where coach_id = $1 order by effective_from, sequence`, [coach.id]);
ok("history: two changes in one transaction recorded in order", h.length === 4 && h[2].status === "active" && h[3].status === "inactive");
ok("coach_was_active: false now", (await q(`select public.coach_was_active($1) a`, [coach.id]))[0].a === false);
ok("coach_was_active: true at a past time when active", (await q(`select public.coach_was_active($1, $2) a`, [coach.id, t_active]))[0].a === true);
ok("coach_was_active: false before the coach existed", (await q(`select public.coach_was_active($1, '2000-01-01') a`, [coach.id]))[0].a === false);
ok("coach_was_active: false for unknown coach", (await q(`select public.coach_was_active(gen_random_uuid()) a`))[0].a === false);

await expectError("coaches: delete blocked (deactivate instead)", `delete from public.coaches where id = '${coach.id}'`, /foreign key/);
await expectError("locations: delete blocked while coaches linked", `delete from public.locations where id = '${kl.id}'`, /foreign key/);

const [asset] = await q(`insert into public.assets (name, asset_type, storage_path, created_by) values ('Hero shot', 'image', 'coaches/test.jpg', '${U1}') returning id, status`);
ok("assets: defaults to draft", asset.status === "draft");
await expectError("assets: invalid type rejected", `insert into public.assets (name, asset_type) values ('x', 'gif')`, /check constraint/);
await expectError("assets: duplicate storage_path rejected", `insert into public.assets (name, asset_type, storage_path) values ('y', 'image', 'coaches/test.jpg')`, /duplicate key/);
await expectError("assets: invalid status rejected", `update public.assets set status = 'live' where id = '${asset.id}'`, /check constraint/);

// --- Activity log ---
const logs = await q(`select action, entity_type, entity_id, actor_id, changes from public.activity_log order by occurred_at`);
const coachUpdates = logs.filter((l) => l.entity_type === "coaches" && l.action === "update");
ok("activity_log: inserts logged for every audited table", ["locations", "coaches", "coach_locations", "assets"].every((t) => logs.some((l) => l.entity_type === t && l.action === "insert")));
ok("activity_log: bio update logs only the changed column", coachUpdates.some((l) => Object.keys(l.changes).join() === "bio" && l.changes.bio.new === "Strength coach"));
ok("activity_log: updated_at never appears in update diffs", coachUpdates.every((l) => !("updated_at" in l.changes)));
ok("activity_log: actor recorded", logs.every((l) => l.actor_id === U1));
ok("activity_log: junction rows keyed by coach id", logs.some((l) => l.entity_type === "coach_locations" && l.entity_id === coach.id));
const before = logs.length;
await db.exec(`update public.coaches set bio = 'Strength coach' where id = '${coach.id}'`);
ok("activity_log: no-op update not logged", (await q(`select count(*)::int n from public.activity_log`))[0].n === before);
await db.exec(`delete from public.coach_locations where coach_id = '${coach.id}' and location_id = '${bkk.id}'`);
ok("activity_log: delete logged with old row", (await q(`select count(*)::int n from public.activity_log where action = 'delete' and entity_type = 'coach_locations'`))[0].n === 1);

// --- Access as authenticated ---
const tables = ["locations", "coaches", "coach_locations", "coach_status_history", "assets"];
await db.exec(`set role authenticated`);
await asUser(U2);
for (const t of tables) {
  try { const r = await q(`select count(*)::int n from public.${t}`); ok(`authenticated: can read ${t}`, r[0].n > 0, `(${r[0].n} rows)`); }
  catch (e) { ok(`authenticated: can read ${t}`, false, e.message); }
}
for (const t of tables) {
  // Build 04: non-admins are stopped by grants or by RLS; either way nothing changes.
  await expectError(`authenticated: insert into ${t} denied`, `insert into public.${t} default values`, /permission denied|row-level security/);
  await expectError(`authenticated: update ${t} denied`, `update public.${t} set created_at = now()`, /permission denied/);
  if (t === "coach_locations") {
    const n = (await db.query(`delete from public.${t}`)).affectedRows ?? 0;
    ok(`authenticated: delete from ${t} removes nothing (RLS)`, n === 0, `(${n} rows)`);
  } else {
    await expectError(`authenticated: delete from ${t} denied`, `delete from public.${t}`, /permission denied/);
  }
}
await expectError("authenticated: read activity_log denied", `select * from public.activity_log`, /permission denied/);
await expectError("authenticated: write activity_log denied", `insert into public.activity_log (action, entity_type) values ('insert', 'x')`, /permission denied/);
await expectError("authenticated: cannot call log_activity()", `select public.log_activity()`, /permission denied|trigger functions can only be called/);
await expectError("authenticated: cannot call record_coach_status_change()", `select public.record_coach_status_change()`, /permission denied|trigger functions can only be called/);
ok("authenticated: can call coach_was_active()", (await q(`select public.coach_was_active($1) a`, [coach.id]))[0].a === false);
ok("authenticated: profiles still limited to own row", (await q(`select id from public.profiles`)).every((r) => r.id === U2));
await db.exec(`reset role`);

// --- Access as anon ---
await db.exec(`set role anon`);
await db.exec(`select set_config('request.jwt.claims', '', false)`);
for (const t of [...tables, "activity_log", "profiles"]) {
  await expectError(`anon: read ${t} denied`, `select * from public.${t}`, /permission denied/);
}
await expectError("anon: cannot call coach_was_active()", `select public.coach_was_active(gen_random_uuid())`, /permission denied/);
await db.exec(`reset role`);

// --- Catalog checks ---
const rls = await q(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`);
ok("catalog: RLS enabled on every public table", rls.every((r) => r.relrowsecurity), rls.map((r) => r.relname).join(", "));
const defs = await q(`select proname, prosecdef, proconfig from pg_proc where pronamespace = 'public'::regnamespace and prosecdef`);
ok("catalog: every security definer function pins search_path", defs.every((d) => (d.proconfig || []).some((c) => c.startsWith("search_path="))), defs.map((d) => d.proname).join(", "));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
