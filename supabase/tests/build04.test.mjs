import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";

const migDir = process.argv[2];
const promoteSql = readFileSync(process.argv[3], "utf8");
const db = new PGlite();
let pass = 0, fail = 0;
const section = (s) => console.log(`\n## ${s}`);
const ok = (name, cond, extra = "") => { if (cond) pass++; else fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const expectError = async (name, sql, match) => {
  try { await db.exec(sql); ok(name, false, "(no error)"); }
  catch (e) { ok(name, !match || match.test(e.message), match && !match.test(e.message) ? `(got: ${e.message})` : ""); }
};
const affected = async (sql) => (await db.query(sql)).affectedRows ?? 0;
const as = async (role, sub) => {
  await db.exec(`reset role`);
  await db.exec(`select set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub }) : ""}', false)`);
  if (role) await db.exec(`set role ${role}`);
};
const promote = (email) => promoteSql.replace("'REPLACE_WITH_EMAIL';", `'${email}';`);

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
const ADMIN = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", MEMBER = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", DUP = "cccccccc-cccc-cccc-cccc-cccccccccccc";
await db.exec(`insert into auth.users (id, email) values ('${ADMIN}', 'admin@example.test'), ('${MEMBER}', 'member@example.test')`);

section("Migrations, with Build 03 data seeded before Build 04");
const files = readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
const build04File = files.find((f) => f.includes("roles_and_coach_registry"));
let existing, existingLoc;
for (const f of files) {
  if (f === build04File) {
    [existing] = await q(`insert into public.coaches (full_name) values ('Existing Coach') returning id`);
    await db.exec(`update public.coaches set status = 'inactive' where id = '${existing.id}'`);
    [existingLoc] = await q(`insert into public.locations (name, country_code, city) values ('Old Branch', 'MY', 'Penang') returning id`);
    await db.exec(`insert into public.coach_locations (coach_id, location_id) values ('${existing.id}', '${existingLoc.id}')`);
  }
  await db.exec(readFileSync(`${migDir}/${f}`, "utf8"));
  console.log(`applied ${f}`);
}

section("Existing Build 02/03 data and behaviour preserved");
ok("existing coach kept, new public fields null", (await one(`select display_name from public.coaches where id = $1`, [existing.id])).display_name === null);
const histCols = (await q(`select attname from pg_attribute where attrelid = 'public.coach_status_history'::regclass and attnum > 0 and not attisdropped order by attnum`)).map((r) => r.attname).join(",");
ok("coach_status_history columns exactly as Build 03", histCols === "id,coach_id,status,effective_from,changed_by,sequence,created_at", histCols);
ok("existing history rows kept", (await q(`select status from public.coach_status_history where coach_id = $1 order by effective_from, sequence`, [existing.id])).map((r) => r.status).join() === "active,inactive");
ok("existing activity_log rows kept", (await one(`select count(*)::int n from public.activity_log`)).n === 4);
ok("coaches has no internal_notes / status_reason columns", (await one(`select count(*)::int n from pg_attribute where attrelid = 'public.coaches'::regclass and attname in ('internal_notes','status_reason') and not attisdropped`)).n === 0);
ok("profiles default to member", (await one(`select count(*)::int n from public.profiles where role = 'member'`)).n === 2);

section("Privilege self-check");
const migText = readFileSync(`${migDir}/${build04File}`, "utf8");
const block = (header) => { const h = migText.indexOf(header); const start = migText.indexOf("do $$", h); const end = migText.indexOf("$$;", start + 5); return migText.slice(start, end + 3); };
const privCheck = block("-- Privileges, step 3");
const staffCheck = block("-- Self-check: exact RLS policy set");
const definerCheck = block("-- Self-check: SECURITY DEFINER functions");
for (const [n, c] of [["privilege", privCheck], ["policy/staff-only", staffCheck], ["definer", definerCheck]]) { await db.exec(c); ok(`${n} check passes on the intended state`, true); }
const coachCols = "full_name, display_name, job_title, bio, status, joined_on, deactivated_on";
const privViolations = [
  ["broad table-level INSERT to authenticated", `grant insert on public.coaches to authenticated`, `revoke insert on public.coaches from authenticated; grant insert (${coachCols}) on public.coaches to authenticated`, /authenticated has unexpected table-level INSERT on coaches/],
  ["table-level INSERT granted to PUBLIC", `grant insert on public.locations to public`, `revoke insert on public.locations from public; grant insert (name, country_code, city, address, status) on public.locations to authenticated`, /anon has unexpected table-level INSERT on locations/],
  ["column UPDATE granted to PUBLIC", `grant update (created_at) on public.locations to public`, `revoke update (created_at) on public.locations from public`, /anon has unexpected UPDATE on locations\.created_at/],
  ["inherited via role membership", `create role sneaky_writer nologin; grant update on public.coach_status_history to sneaky_writer; grant sneaky_writer to authenticated`, `revoke sneaky_writer from authenticated; drop owned by sneaky_writer; drop role sneaky_writer`, /authenticated has unexpected table-level UPDATE on coach_status_history/],
  ["unexpected column write on a non-protected column", `grant update (name) on public.assets to authenticated`, `revoke update (name) on public.assets from authenticated`, /authenticated has unexpected UPDATE on assets\.name/],
  ["unexpected column REFERENCES", `grant references (full_name) on public.coaches to authenticated`, `revoke references (full_name) on public.coaches from authenticated`, /authenticated has unexpected REFERENCES on coaches\.full_name/],
  ["anon column SELECT on activity_log", `grant select (changes) on public.activity_log to anon`, `revoke select (changes) on public.activity_log from anon`, /anon has unexpected SELECT on activity_log\.changes/],
  ["created_at made writable", `grant update (created_at) on public.coaches to authenticated`, `revoke update (created_at) on public.coaches from authenticated`, /authenticated has unexpected UPDATE on coaches\.created_at/],
  ["DELETE on coaches", `grant delete on public.coaches to authenticated`, `revoke delete on public.coaches from authenticated`, /authenticated has unexpected table-level DELETE on coaches/],
  ["writes on status reasons", `grant insert (reason) on public.coach_status_change_reasons to authenticated`, `revoke insert (reason) on public.coach_status_change_reasons from authenticated`, /authenticated has unexpected INSERT on coach_status_change_reasons\.reason/],
  ["anon read of internal notes", `grant select on public.coach_internal_notes to anon`, `revoke select on public.coach_internal_notes from anon`, /anon has unexpected table-level SELECT on coach_internal_notes/],
  ["expected grant missing", `revoke select on public.coaches from authenticated`, `grant select on public.coaches to authenticated`, /authenticated is missing table-level SELECT on coaches/],
  ["trigger function executable via PUBLIC", `grant execute on function public.log_activity() to public`, `revoke execute on function public.log_activity() from public`, /has unexpected EXECUTE on public\.log_activity\(\)/],
];
for (const [label, inject, cleanup, match] of privViolations) { await db.exec(inject); await expectError(`detects: ${label}`, privCheck, match); await db.exec(cleanup); }
await db.exec(privCheck); ok("privilege check passes again after cleanup", true);

section("Exact RLS policy self-check (planted unsafe policies)");
const pathBefore = (await one(`select current_setting('search_path') p`)).p;
await db.exec(staffCheck);
ok("policy check restores the caller's search_path", (await one(`select current_setting('search_path') p`)).p === pathBefore, pathBefore);
const ADMIN_EXPR = "(select public.is_admin())";
const policyViolations = [
  ["USING is_admin() OR true on notes read policy", `alter policy "Admins can read internal notes" on public.coach_internal_notes using (${ADMIN_EXPR} or true)`, `alter policy "Admins can read internal notes" on public.coach_internal_notes using (${ADMIN_EXPR})`, /policy "Admins can read internal notes" on coach_internal_notes: USING is/],
  ["extra permissive policy mentioning is_admin()", `create policy sneaky on public.coach_internal_notes for select to authenticated using (${ADMIN_EXPR} or true)`, `drop policy sneaky on public.coach_internal_notes`, /unexpected PERMISSIVE policy "sneaky" on coach_internal_notes/],
  ["extra permissive policy on reasons", `create policy leak on public.coach_status_change_reasons for select to authenticated using (true)`, `drop policy leak on public.coach_status_change_reasons`, /unexpected PERMISSIVE policy "leak" on coach_status_change_reasons/],
  ["extra restrictive policy", `create policy extra_restrict on public.coaches as restrictive for select to authenticated using (true)`, `drop policy extra_restrict on public.coaches`, /unexpected RESTRICTIVE policy "extra_restrict" on coaches/],
  ["extra policy on activity_log", `create policy peek on public.activity_log for select to authenticated using (true)`, `drop policy peek on public.activity_log`, /unexpected PERMISSIVE policy "peek" on activity_log/],
  ["notes policy widened to PUBLIC", `alter policy "Admins can edit internal notes" on public.coach_internal_notes to public`, `alter policy "Admins can edit internal notes" on public.coach_internal_notes to authenticated`, /"Admins can edit internal notes" on coach_internal_notes: must apply to authenticated only/],
  ["notes policy also granted to anon", `alter policy "Admins can read internal notes" on public.coach_internal_notes to authenticated, anon`, `alter policy "Admins can read internal notes" on public.coach_internal_notes to authenticated`, /"Admins can read internal notes" on coach_internal_notes: must apply to authenticated only/],
  ["notes policy deleted", `drop policy "Admins can remove internal notes" on public.coach_internal_notes`, `create policy "Admins can remove internal notes" on public.coach_internal_notes for delete to authenticated using (${ADMIN_EXPR})`, /missing policy "Admins can remove internal notes" on coach_internal_notes/],
  ["reasons policy turned into FOR ALL", `drop policy "Admins can read status change reasons" on public.coach_status_change_reasons; create policy "Admins can read status change reasons" on public.coach_status_change_reasons for all to authenticated using (${ADMIN_EXPR})`, `drop policy "Admins can read status change reasons" on public.coach_status_change_reasons; create policy "Admins can read status change reasons" on public.coach_status_change_reasons for select to authenticated using (${ADMIN_EXPR})`, /"Admins can read status change reasons" on coach_status_change_reasons: command is \*, expected r/],
  ["registry update policy USING true", `alter policy "Admins can edit coaches" on public.coaches using (true)`, `alter policy "Admins can edit coaches" on public.coaches using (${ADMIN_EXPR})`, /"Admins can edit coaches" on coaches: USING is true/],
  ["registry insert policy WITH CHECK is_admin() OR true", `alter policy "Admins can add locations" on public.locations with check (${ADMIN_EXPR} or true)`, `alter policy "Admins can add locations" on public.locations with check (${ADMIN_EXPR})`, /"Admins can add locations" on locations: WITH CHECK is/],
  ["registry delete policy USING not admin", `alter policy "Admins can unassign coaches from locations" on public.coach_locations using ((select auth.uid()) is not null)`, `alter policy "Admins can unassign coaches from locations" on public.coach_locations using (${ADMIN_EXPR})`, /"Admins can unassign coaches from locations" on coach_locations: USING is/],
  ["update policy WITH CHECK removed", `drop policy "Admins can edit locations" on public.locations; create policy "Admins can edit locations" on public.locations for update to authenticated using (${ADMIN_EXPR})`, `drop policy "Admins can edit locations" on public.locations; create policy "Admins can edit locations" on public.locations for update to authenticated using (${ADMIN_EXPR}) with check (${ADMIN_EXPR})`, /"Admins can edit locations" on locations: WITH CHECK is none/],
  ["Build 02 profile policy widened", `alter policy "Users can read their own profile" on public.profiles using (true)`, `alter policy "Users can read their own profile" on public.profiles using ((select auth.uid()) = id)`, /"Users can read their own profile" on profiles: USING is true/],
  ["Build 03 read policy widened to PUBLIC", `alter policy "Signed-in users can read coach status history" on public.coach_status_history to public`, `alter policy "Signed-in users can read coach status history" on public.coach_status_history to authenticated`, /"Signed-in users can read coach status history" on coach_status_history: must apply to authenticated only/],
  ["is_admin lookalike in another schema", `create schema evil; create function evil.is_admin() returns boolean language sql as $$ select true $$; alter policy "Admins can read internal notes" on public.coach_internal_notes using ((select evil.is_admin()))`, `alter policy "Admins can read internal notes" on public.coach_internal_notes using (${ADMIN_EXPR}); drop schema evil cascade`, /"Admins can read internal notes" on coach_internal_notes: USING is \( SELECT evil\.is_admin\(\)/],
  ["RLS disabled on reasons", `alter table public.coach_status_change_reasons disable row level security`, `alter table public.coach_status_change_reasons enable row level security`, /RLS is not enabled on coach_status_change_reasons/],
  ["internal_notes column re-added to coaches", `alter table public.coaches add column internal_notes text`, `alter table public.coaches drop column internal_notes`, /coaches still has a staff-only column/],
  ["log_activity() attached to notes", `create trigger leaky_log after insert on public.coach_internal_notes for each row execute function public.log_activity()`, `drop trigger leaky_log on public.coach_internal_notes`, /trigger leaky_log on coach_internal_notes uses (public\.)?log_activity, which would copy note contents/],
  ["redacting audit trigger removed", `drop trigger coach_internal_notes_log_activity on public.coach_internal_notes`, `create trigger coach_internal_notes_log_activity after insert or update or delete on public.coach_internal_notes for each row execute function public.log_coach_internal_notes_activity()`, /coach_internal_notes is not audited by log_coach_internal_notes_activity/],
];
for (const [label, inject, cleanup, match] of policyViolations) { await db.exec(inject); await expectError(`detects: ${label}`, staffCheck, match); await db.exec(cleanup); }
await db.exec(staffCheck); ok("policy check passes again after all cleanups", true);
ok("search_path still restored after failed runs", (await one(`select current_setting('search_path') p`)).p === pathBefore);

section("SECURITY DEFINER self-check");
const definerViolations = [
  ["surprise definer function", `create function public.sneaky() returns int language sql security definer set search_path = '' as $$ select 1 $$`, `drop function public.sneaky()`, /unexpected SECURITY DEFINER function sneaky\(\)/],
  ["search_path not pinned", `alter function public.log_activity() set search_path = public`, `alter function public.log_activity() set search_path = ''`, /log_activity\(\) does not pin search_path/],
  ["owned by another role", `create role other_owner nologin; alter function public.record_coach_status_change() owner to other_owner`, `alter function public.record_coach_status_change() owner to postgres; drop role other_owner`, /record_coach_status_change\(\) is owned by other_owner/],
  ["owner role has authenticated as member", `create role api_owner nologin; grant api_owner to authenticated; alter function public.handle_new_user() owner to api_owner`, `alter function public.handle_new_user() owner to postgres; revoke api_owner from authenticated; drop role api_owner`, /handle_new_user\(\) owner api_owner has anon\/authenticated as a member/],
  ["definer downgraded to invoker", `alter function public.is_admin() security invoker`, `alter function public.is_admin() security definer`, /is_admin\(\) is not SECURITY DEFINER/],
  ["set_coach_status made definer (would bypass RLS)", `alter function public.set_coach_status(uuid, text, text, date) security definer`, `alter function public.set_coach_status(uuid, text, text, date) security invoker`, /set_coach_status must be SECURITY INVOKER|unexpected SECURITY DEFINER function set_coach_status/],
];
for (const [label, inject, cleanup, match] of definerViolations) { await db.exec(inject); await expectError(`detects: ${label}`, definerCheck, match); await db.exec(cleanup); }
await db.exec(definerCheck); ok("definer check passes again after cleanup", true);

section("Admin promotion script (SQL Editor: auth.uid() is null)");
await as(null, null);
await expectError("placeholder email refused", promoteSql, /Set target_email/);
await expectError("blank email refused", promoteSql.replace("'REPLACE_WITH_EMAIL';", "'   ';"), /blank or not a valid email/);
await expectError("invalid email (no @) refused", promote("not-an-email"), /blank or not a valid email/);
await expectError("invalid email (no domain dot) refused", promote("someone@localhost"), /blank or not a valid email/);
await expectError("invalid email (spaces) refused", promote("some one@example.test"), /blank or not a valid email/);
ok("refused runs changed nothing", (await one(`select count(*)::int n from public.profiles where role = 'admin'`)).n === 0);
// Whole-file find-and-replace (what broke the old script): must still work.
const wholeFile = promoteSql.split("REPLACE_WITH_EMAIL").join("member@example.test");
ok("whole-file replace leaves the guard intact", wholeFile.includes("'REPLACE' || '_WITH_' || 'EMAIL'"));
const wf = await db.exec(`begin;\n${wholeFile}\nrollback;`);
const wfRows = wf.find((r) => r.fields?.some((f) => f.name === "promoted_at"))?.rows ?? [];
ok("whole-file replace promotes exactly the intended profile (checked, then rolled back)", wfRows.length === 1 && wfRows[0].email === "member@example.test", JSON.stringify(wfRows.map((r) => r.email)));
ok("rollback left no admins", (await one(`select count(*)::int n from public.profiles where role = 'admin'`)).n === 0);
await expectError("unknown email changes nothing", promote("nobody@example.test"), /found 0/);
await db.exec(`insert into auth.users (id, email) values ('${DUP}', 'ADMIN@example.test')`);
await expectError("two matching profiles changes nothing", promote("admin@example.test"), /found 2/);
await db.exec(`delete from auth.users where id = '${DUP}'`);
const res = await db.exec(promote("Admin@Example.test"));
const verifyRows = res[res.length - 1].rows;
ok("promotion succeeds for exactly one match; verification lists the admin", verifyRows.length === 1 && verifyRows[0].role === "admin" && verifyRows[0].promoted_at !== null);
const roleLog = await q(`select actor_id, changes from public.activity_log where entity_type = 'profiles'`);
ok("role change logged: only role column, null actor", roleLog.length === 1 && roleLog[0].actor_id === null && Object.keys(roleLog[0].changes).join() === "role");

section("Admin: registry writes, notes, status with reasons");
await as("authenticated", ADMIN);
ok("is_admin() true", (await one(`select public.is_admin() a`)).a === true);
const [loc] = await q(`insert into public.locations (name, country_code, city) values ('MOVE Bangsar', 'MY', 'Kuala Lumpur') returning id`);
const [loc2] = await q(`insert into public.locations (name, country_code, city) values ('MOVE Sukhumvit', 'TH', 'Bangkok') returning id`);
ok("insert and edit locations", !!loc.id && (await affected(`update public.locations set address = '1 Jalan Telawi' where id = '${loc.id}'`)) === 1);
const [coach] = await q(`insert into public.coaches (full_name, display_name, job_title, bio, joined_on) values ('Aisyah Rahman', 'Aisyah', 'Strength & Conditioning', 'Ten years coaching.', '2024-03-01') returning id`);
ok("insert and edit a coach", !!coach.id && (await affected(`update public.coaches set job_title = 'Head Coach' where id = '${coach.id}'`)) === 1);
await db.exec(`insert into public.coach_locations (coach_id, location_id) values ('${coach.id}', '${loc.id}'), ('${coach.id}', '${loc2.id}')`);
ok("assign two locations", (await one(`select count(*)::int n from public.coach_locations where coach_id = $1`, [coach.id])).n === 2);
await db.exec(`insert into public.coach_internal_notes (coach_id, notes) values ('${coach.id}', 'Prefers morning shoots')`);
ok("admin adds internal notes and can read them", (await one(`select notes from public.coach_internal_notes where coach_id = $1`, [coach.id])).notes === "Prefers morning shoots");
ok("admin edits internal notes", (await affected(`update public.coach_internal_notes set notes = 'Prefers morning shoots; no Sundays' where coach_id = '${coach.id}'`)) === 1);
await expectError("blank notes rejected", `update public.coach_internal_notes set notes = '  ' where coach_id = '${coach.id}'`, /check constraint/);

await db.exec(`select public.set_coach_status('${coach.id}', 'inactive', 'Medical leave')`);
const today = (await one(`select current_date::text d`)).d;
ok("set_coach_status: inactive, deactivated_on defaults to today", (await one(`select status, deactivated_on::text d from public.coaches where id = $1`, [coach.id])).d === today);
const reasonFor = async () => (await q(`select h.status, r.reason from public.coach_status_history h left join public.coach_status_change_reasons r on r.status_history_id = h.id where h.coach_id = $1 order by h.effective_from, h.sequence`, [coach.id])).map((x) => `${x.status}:${x.reason ?? "-"}`).join(" > ");
ok("reason stored against the new history row (admin can read)", (await reasonFor()) === "active:- > inactive:Medical leave", await reasonFor());
ok("history row actor is the admin", (await one(`select changed_by from public.coach_status_history where coach_id = $1 order by effective_from desc, sequence desc limit 1`, [coach.id])).changed_by === ADMIN);
await db.exec(`select public.set_coach_status('${coach.id}', 'active')`);
ok("status change without a reason records none (no reuse)", (await reasonFor()).endsWith("inactive:Medical leave > active:-"), await reasonFor());
ok("reactivation clears deactivated_on", (await one(`select deactivated_on from public.coaches where id = $1`, [coach.id])).deactivated_on === null);
await db.exec(`begin; select public.set_coach_status('${coach.id}', 'inactive', 'Sabbatical', '2026-11-15'); update public.coaches set status = 'active' where id = '${coach.id}'; commit;`);
ok("reason consumed: a second change in the same transaction gets none", (await reasonFor()).endsWith("inactive:Sabbatical > active:-"), await reasonFor());
await db.exec(`select public.set_coach_status('${coach.id}', 'inactive', 'Left MOVE', '2026-12-01')`);
ok("explicit deactivation date stored", (await one(`select deactivated_on::text d from public.coaches where id = $1`, [coach.id])).d === "2026-12-01");
await expectError("same status again refused", `select public.set_coach_status('${coach.id}', 'inactive', 'x')`, /already inactive/);
await expectError("invalid status refused", `select public.set_coach_status('${coach.id}', 'retired')`, /active or inactive/);
await expectError("over-long reason refused", `select public.set_coach_status('${coach.id}', 'active', repeat('x', 501))`, /500 characters/);
await expectError("deactivation before joining date refused", `select public.set_coach_status('${existing.id}', 'active'); select public.set_coach_status('${existing.id}', 'inactive', null, '1999-01-01'); update public.coaches set joined_on = '2000-01-01' where id = '${existing.id}'`, /check constraint/);
await db.exec(`select public.set_coach_status('${coach.id}', 'active', 'Returned')`);
ok("coach_was_active true now", (await one(`select public.coach_was_active($1) a`, [coach.id])).a === true);
ok("past reasons all preserved", (await reasonFor()) === "active:- > inactive:Medical leave > active:- > inactive:Sabbatical > active:- > inactive:Left MOVE > active:Returned", await reasonFor());

section("Admin: protected columns, deletes and immutable reasons");
for (const [t, col, val] of [["coaches", "created_at", "now()"], ["coaches", "updated_at", "now()"], ["coaches", "id", "gen_random_uuid()"], ["locations", "created_at", "now()"], ["locations", "id", "gen_random_uuid()"], ["coach_internal_notes", "coach_id", "gen_random_uuid()"], ["coach_internal_notes", "created_at", "now()"]]) {
  await expectError(`update ${t}.${col} denied`, `update public.${t} set ${col} = ${val} where false`, /permission denied/);
}
await expectError("delete coach denied", `delete from public.coaches where id = '${coach.id}'`, /permission denied/);
await expectError("delete location denied", `delete from public.locations where id = '${loc.id}'`, /permission denied/);
await expectError("insert a reason directly denied", `insert into public.coach_status_change_reasons (status_history_id, coach_id, reason) select id, coach_id, 'forged' from public.coach_status_history limit 1`, /permission denied/);
await expectError("rewrite a past reason denied", `update public.coach_status_change_reasons set reason = 'rewritten'`, /permission denied/);
await expectError("delete a past reason denied", `delete from public.coach_status_change_reasons`, /permission denied/);
await expectError("write history directly denied", `insert into public.coach_status_history (coach_id, status) values ('${coach.id}', 'inactive')`, /permission denied/);
await expectError("promote others denied", `update public.profiles set role = 'admin' where id = '${MEMBER}'`, /permission denied/);

section("Member: no staff-only data, every write rejected");
await as("authenticated", MEMBER);
ok("is_admin() false", (await one(`select public.is_admin() a`)).a === false);
const memberCoach = await one(`select * from public.coaches where id = $1`, [coach.id]);
ok("member can read coaches with select *", !!memberCoach && !("internal_notes" in memberCoach) && !("status_reason" in memberCoach));
ok("member sees history (who/when) without reasons", (await q(`select * from public.coach_status_history where coach_id = $1`, [coach.id])).length === 7 && !("reason" in (await one(`select * from public.coach_status_history limit 1`))));
ok("member sees 0 internal notes", (await one(`select count(*)::int n from public.coach_internal_notes`)).n === 0);
ok("member sees 0 status reasons", (await one(`select count(*)::int n from public.coach_status_change_reasons`)).n === 0);
ok("member join history->reasons yields no reason text", !(await q(`select r.reason from public.coach_status_history h left join public.coach_status_change_reasons r on r.status_history_id = h.id`)).some((r) => r.reason));
await expectError("member adds notes rejected (RLS)", `insert into public.coach_internal_notes (coach_id, notes) values ('${existing.id}', 'x')`, /row-level security/);
ok("member edits notes: 0 rows", (await affected(`update public.coach_internal_notes set notes = 'hacked'`)) === 0);
ok("member deletes notes: 0 rows", (await affected(`delete from public.coach_internal_notes`)) === 0);
await expectError("member set_coach_status refused", `select public.set_coach_status('${coach.id}', 'inactive', 'member attempt')`, /not allowed/);
ok("member attempt changed nothing", (await one(`select status from public.coaches where id = $1`, [coach.id])).status === "active");
await expectError("insert coach rejected (RLS)", `insert into public.coaches (full_name) values ('Sneaky')`, /row-level security/);
await expectError("insert location rejected (RLS)", `insert into public.locations (name, country_code, city) values ('X', 'MY', 'KL')`, /row-level security/);
ok("update coach affects 0 rows", (await affected(`update public.coaches set full_name = 'Hacked'`)) === 0);
ok("update location affects 0 rows", (await affected(`update public.locations set city = 'Hacked'`)) === 0);
ok("delete assignment affects 0 rows", (await affected(`delete from public.coach_locations`)) === 0);
await expectError("delete coach denied", `delete from public.coaches`, /permission denied/);
await expectError("promote self denied", `update public.profiles set role = 'admin' where id = '${MEMBER}'`, /permission denied/);
await expectError("read activity_log denied", `select * from public.activity_log`, /permission denied/);
await as(null, null);
ok("notes unchanged after member attempts", (await one(`select notes from public.coach_internal_notes where coach_id = $1`, [coach.id])).notes === "Prefers morning shoots; no Sundays");

section("Audit (no note contents in activity_log)");
const audit = await q(`select action, entity_type, entity_id, actor_id, changes from public.activity_log where actor_id = $1`, [ADMIN]);
ok("admin writes logged for locations, coaches, assignments, notes", ["locations", "coaches", "coach_locations", "coach_internal_notes"].every((t) => audit.some((a) => a.entity_type === t)));
ok("notes audit keyed by coach id", audit.some((a) => a.entity_type === "coach_internal_notes" && a.entity_id === coach.id && a.action === "update"));
await as("authenticated", ADMIN);
await db.exec(`insert into public.coach_internal_notes (coach_id, notes) values ('${existing.id}', 'CONFIDENTIAL: salary dispute')`);
await db.exec(`update public.coach_internal_notes set notes = 'CONFIDENTIAL: resolved' where coach_id = '${existing.id}'`);
await db.exec(`update public.coach_internal_notes set notes = 'CONFIDENTIAL: resolved' where coach_id = '${existing.id}'`);
await db.exec(`delete from public.coach_internal_notes where coach_id = '${existing.id}'`);
await as(null, null);
const noteLog = await q(`select action, actor_id, changes from public.activity_log where entity_type = 'coach_internal_notes' and entity_id = $1 order by occurred_at`, [existing.id]);
ok("notes add/edit/remove each logged once (no-op edit skipped)", noteLog.map((l) => `${l.action}:${l.changes.notes}`).sort().join() === "delete:removed,insert:added,update:edited", noteLog.map((l) => `${l.action}:${l.changes.notes}`).join());
ok("notes audit records actor", noteLog.every((l) => l.actor_id === ADMIN));
ok("notes audit changes contain only {notes: added|edited|removed}", noteLog.every((l) => Object.keys(l.changes).join() === "notes"));
const wholeLog = JSON.stringify(await q(`select * from public.activity_log`));
ok("no note text anywhere in activity_log", !/CONFIDENTIAL|morning shoots|no Sundays/.test(wholeLog));
ok("status change logged", audit.some((a) => a.entity_type === "coaches" && a.changes.status?.new === "inactive"));

section("AI-safe view");
await as("authenticated", ADMIN);
await db.exec(`update public.locations set status = 'inactive' where id = '${loc.id}'`);
await as("authenticated", MEMBER);
const view = await q(`select * from public.coach_creative_profiles`);
ok("member can read it; active coaches only", view.some((v) => v.id === coach.id) && !view.some((v) => v.id === existing.id));
ok("columns are public fields only", Object.keys(view[0]).sort().join() === ["bio", "display_name", "full_name", "id", "job_title", "location_names"].sort().join());
ok("no notes or reasons anywhere in output", !/morning shoots|Medical leave|Sabbatical|Left MOVE|Returned/.test(JSON.stringify(view)));
ok("inactive locations excluded", view.find((v) => v.id === coach.id).location_names.join() === "MOVE Sukhumvit");
await expectError("view is read-only", `update public.coach_creative_profiles set bio = 'x'`, /cannot update|not updatable|permission denied/);
await as(null, null);
await db.exec(`create role view_only nologin; grant usage on schema public to view_only; grant select on public.coach_creative_profiles to view_only;`);
await db.exec(`set role view_only`);
await expectError("security_invoker: view grant alone exposes nothing", `select * from public.coach_creative_profiles`, /permission denied for table/);
await as(null, null);
await db.exec(`create role no_policy nologin; grant usage on schema public, auth to no_policy; grant execute on function auth.uid() to no_policy;
  grant select on public.coach_creative_profiles, public.coaches, public.coach_locations, public.locations to no_policy;`);
await db.exec(`set role no_policy`);
ok("security_invoker: underlying RLS applies (no policy -> 0 rows)", (await one(`select count(*)::int n from public.coach_creative_profiles`)).n === 0);
await as(null, null);

section("Anon");
await as("anon", null);
for (const t of ["coaches", "locations", "coach_locations", "coach_internal_notes", "coach_status_change_reasons", "coach_creative_profiles", "profiles"]) {
  await expectError(`read ${t} denied`, `select * from public.${t}`, /permission denied/);
}
await expectError("set_coach_status denied", `select public.set_coach_status('${coach.id}', 'inactive')`, /permission denied/);
await expectError("is_admin() denied", `select public.is_admin()`, /permission denied/);
await as(null, null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
