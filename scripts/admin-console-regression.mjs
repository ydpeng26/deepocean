import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
// Run against an isolated embedded Postgres, never a hosted project.
const { PGlite } = await import(process.env.ADMIN_TEST_PGLITE || "@electric-sql/pglite");
const db = new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA account_private; CREATE SCHEMA supdiver_private;
GRANT USAGE ON SCHEMA auth,account_private,supdiver_private TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,created_at timestamptz DEFAULT now(),email_confirmed_at timestamptz,deleted_at timestamptz,is_anonymous boolean DEFAULT false);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,display_name text);
CREATE TABLE public.dives(id uuid PRIMARY KEY,user_id uuid,dive_count integer);
CREATE TABLE public.forum_posts(id uuid PRIMARY KEY,user_id uuid,title text,body text,author_name text,created_at timestamptz DEFAULT now(),visibility text DEFAULT 'public');
CREATE TABLE public.forum_comments(id uuid PRIMARY KEY,post_id uuid);
CREATE TABLE public.website_feedback(status text); CREATE TABLE public.guest_contact_messages(status text);
CREATE TABLE account_private.deletion_jobs(user_id uuid);
CREATE TABLE supdiver_private.feedback_administrators(user_id uuid PRIMARY KEY);
ALTER TABLE supdiver_private.feedback_administrators ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION account_private.member_active() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM auth.users WHERE id=auth.uid()) AND NOT EXISTS(SELECT 1 FROM account_private.deletion_jobs WHERE user_id=auth.uid()) $$;
CREATE FUNCTION supdiver_private.is_feedback_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT auth.uid() IS NOT NULL AND coalesce((auth.jwt()->>'is_anonymous')::boolean,false)=false AND account_private.member_active() AND EXISTS(SELECT 1 FROM supdiver_private.feedback_administrators WHERE user_id=auth.uid()) $$;
ALTER TABLE public.forum_posts ENABLE ROW LEVEL SECURITY;
CREATE POLICY readable ON public.forum_posts FOR SELECT TO authenticated USING(visibility='public' OR user_id=auth.uid());
CREATE POLICY private_boundary ON public.forum_posts AS RESTRICTIVE FOR SELECT TO authenticated USING(visibility='public' OR user_id=auth.uid());
ALTER TABLE public.forum_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY readable ON public.forum_comments FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.forum_posts p WHERE p.id=post_id));
GRANT SELECT ON public.forum_posts,public.forum_comments TO authenticated;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('00000000-0000-4000-8000-000000000001','admin@example.invalid',now()),('00000000-0000-4000-8000-000000000002','member@example.invalid',now());
INSERT INTO supdiver_private.feedback_administrators VALUES('00000000-0000-4000-8000-000000000001');
INSERT INTO public.profiles VALUES('00000000-0000-4000-8000-000000000002','<script>alert(1)</script>');
INSERT INTO public.dives VALUES('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000002',12),('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000002',1);
INSERT INTO public.forum_posts(id,user_id,title,body,author_name) VALUES('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000002','Public title','Public body','Member');
INSERT INTO public.forum_posts(id,user_id,title,body,author_name,visibility) VALUES('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000002','Private title','PRIVATE BODY','Member','private');
INSERT INTO public.forum_comments VALUES('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000020');`);
await db.exec(
  await readFile(
    new URL("../supabase/migrations/20261201124108_admin_console.sql", import.meta.url),
    "utf8",
  ),
);
const admin = "00000000-0000-4000-8000-000000000001",
  member = "00000000-0000-4000-8000-000000000002",
  post = "00000000-0000-4000-8000-000000000020";
async function login(id, claims = {}) {
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
    [id, JSON.stringify(claims)],
  );
  await db.exec("SET ROLE authenticated");
}
async function value(sql) {
  return (await db.query(sql)).rows[0].value;
}
const deny = async (sql) => assert.rejects(() => db.query(sql));
await db.exec("SET ROLE anon");
await deny("SELECT public.admin_overview()");
await login(member, { is_admin: true, role: "admin" });
for (const call of [
  "admin_overview()",
  "admin_users()",
  "admin_posts()",
  "admin_events()",
  `admin_moderate_post('${post}',false,true,'x')`,
])
  await deny("SELECT public." + call);
await deny("SELECT * FROM supdiver_private.post_moderation");
console.log(
  "PASS anonymous, ordinary member and forged metadata cannot access admin APIs or private state",
);
await login(admin);
let overview = await value("SELECT public.admin_overview() AS value");
assert.equal(overview.logs, 2);
assert.equal(overview.dives, 13);
assert.equal(overview.users, 2);
let users = await value("SELECT public.admin_users('member@',0) AS value");
assert.equal(users.total, 1);
assert.equal(users.rows[0].dives, 13);
assert.equal(users.rows[0].logs, 2);
assert.equal(users.rows[0].posts, 1);
assert.equal((await value("SELECT public.admin_users('%',0) AS value")).total, 0);
assert.equal((await value("SELECT public.admin_users('',1) AS value")).rows.length, 0);
await deny("SELECT public.admin_users(null,-1)");
await deny("SELECT public.admin_posts('',0,'invalid')");
console.log(
  "PASS weighted counts, user filters, literal search and bounded deterministic pagination",
);
assert.equal((await value("SELECT public.admin_posts() AS value")).total, 1);
await deny(
  "SELECT public.admin_moderate_post('00000000-0000-4000-8000-000000000021',false,true,'x')",
);
await deny(`SELECT public.admin_moderate_post('${post}',false,true,' ')`);
await db.query(`SELECT public.admin_moderate_post('${post}',false,true,'Review required')`);
await deny(`SELECT public.admin_moderate_post('${post}',false,true,'Concurrent stale edit')`);
assert.equal((await value("SELECT public.admin_events() AS value")).total, 1);
await login(member);
assert.equal(
  (await db.query(`SELECT * FROM public.forum_posts WHERE id='${post}'`)).rows.length,
  0,
);
assert.equal((await db.query("SELECT * FROM public.forum_comments")).rows.length, 0);
await deny(`UPDATE supdiver_private.post_moderation SET hidden=false WHERE post_id='${post}'`);
console.log(
  "PASS hidden posts and child comments denied even for owner, stale change conflicts and single audit event",
);
await login(admin);
assert.equal((await value("SELECT public.admin_posts('',0,'hidden') AS value")).total, 1);
await db.query(`SELECT public.admin_moderate_post('${post}',true,false,'Reviewed and restored')`);
assert.equal((await value("SELECT public.admin_events() AS value")).total, 2);
assert.equal(
  (await value("SELECT public.admin_posts('',0,'visible') AS value")).rows[0].body,
  "Public body",
);
await login(member);
assert.equal(
  (await db.query(`SELECT * FROM public.forum_posts WHERE id='${post}'`)).rows.length,
  1,
);
console.log(
  "PASS restore preserves content and makes parent readable again, private posts excluded",
);
await login(admin, { is_anonymous: true });
await deny("SELECT public.admin_overview()");
await db.exec("RESET ROLE");
await db.query("INSERT INTO account_private.deletion_jobs VALUES($1)", [admin]);
await login(admin);
await deny("SELECT public.admin_users()");
await db.exec("RESET ROLE");
await db.exec("DELETE FROM account_private.deletion_jobs");
await db.exec("DELETE FROM supdiver_private.feedback_administrators");
await login(admin);
await deny("SELECT public.admin_posts()");
console.log("PASS anonymous, deleting and revoked administrators denied immediately");
await db.close();
