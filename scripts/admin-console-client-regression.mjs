import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
function load(path, imports) {
  const module = { exports: {} };
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(new URL("../" + path, import.meta.url), "utf8"), {
      compilerOptions: { module: 1, target: 9, jsx: 4 },
    }).outputText,
    {
      module,
      exports: module.exports,
      require: (name) => {
        if (!(name in imports)) throw Error(name);
        return imports[name];
      },
    },
  );
  return module.exports;
}
let account = "admin",
  switched = false,
  error = null;
const calls = [];
const lib = load("src/lib/admin-console.ts", {
  "@/integrations/supabase/client": {
    supabase: {
      auth: { getSession: async () => ({ data: { session: { user: { id: account } } } }) },
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (switched) account = "other";
        return { data: { total: 0, rows: [] }, error };
      },
    },
  },
});
await lib.adminRead("admin", "users", " user ", 2);
assert.equal(calls.at(-1).name, "admin_users");
assert.equal(calls.at(-1).args.p_page, 2);
assert.equal(calls.at(-1).args.p_search, "user");
await assert.rejects(lib.adminRead("other", "overview"), (e) => e.code === "account");
switched = true;
await assert.rejects(lib.adminRead("admin", "overview"), (e) => e.code === "account");
account = "admin";
switched = false;
await assert.rejects(lib.adminRead("admin", "users", "", -1), (e) => e.code === "load");
await lib.moderatePost("admin", { id: "post", hidden: true }, " restore ");
assert.equal(calls.at(-1).args.p_expected, true);
assert.equal(calls.at(-1).args.p_hidden, false);
assert.equal(calls.at(-1).args.p_reason, "restore");
error = { code: "40001" };
await assert.rejects(
  lib.moderatePost("admin", { id: "post", hidden: false }, "reason"),
  (e) => e.code === "conflict",
);
error = null;
switched = true;
await assert.rejects(
  lib.moderatePost("admin", { id: "post", hidden: false }, "reason"),
  (e) => e.code === "account",
);
console.log(
  "PASS actual client checks account before/after requests, bounded pages, search, CAS and conflict errors",
);
let section = "overview",
  language = "en",
  permission = true,
  pending = false;
let result = null;
const imports = {
  react: {
    ...React,
    useState(initial) {
      const i = thisUnused();
      return [states[i] ?? initial, () => {}];
    },
    useEffect() {},
    useRef(value) {
      return { current: value };
    },
  },
  "react/jsx-runtime": jsx,
  "@tanstack/react-router": {
    createFileRoute: () => () => ({ useRouteContext: () => ({ user: { id: "admin" } }) }),
    Link: ({ to, children, ...props }) =>
      React.createElement("a", { href: to, ...props }, children),
  },
  "@/hooks/useFeedbackAdmin": {
    useFeedbackAdmin: () => ({
      data: permission,
      isPending: pending,
      isError: false,
      refetch() {},
    }),
  },
  "@/i18n/LanguageProvider": { useLanguage: () => ({ language }) },
  "@/lib/admin-console": lib,
  "@/styles/admin-console.css": {},
};
let cursor = 0,
  states = [];
function thisUnused() {
  return cursor++;
}
const { AdminConsole } = load("src/routes/_authenticated/admin.tsx", imports);
function render() {
  cursor = 0;
  const key = JSON.stringify([section, 0, "", "all", 0]);
  states = [
    section,
    0,
    "",
    "",
    "all",
    0,
    result ? { owner: "admin", key, value: result } : null,
    "",
    false,
    "",
    null,
    "",
  ];
  return renderToStaticMarkup(React.createElement(AdminConsole));
}
result = {
  users: 2,
  new_users: 1,
  logs: 2,
  dives: 13,
  public_posts: 1,
  hidden_posts: 0,
  unread_feedback: 1,
  generated_at: "2026-12-01T01:00:00Z",
};
assert.match(render(), /Recorded dives/);
assert.match(render(), />13</);
section = "posts";
result = {
  total: 1,
  rows: [
    {
      id: "x",
      title: "<script>evil()</script>",
      body: "SECRET_PRIVATE_BODY",
      author_name: "Member",
      created_at: "2026-12-01",
      hidden: true,
      reason: "review",
    },
  ],
};
const html = render();
assert(!html.includes("<script>"));
assert(html.includes("&lt;script&gt;"));
assert(html.includes("Restore"));
permission = false;
assert(!render().includes("SECRET_PRIVATE_BODY"));
permission = true;
pending = true;
assert(!render().includes("SECRET_PRIVATE_BODY"));
pending = false;
language = "zh-CN";
assert(render().includes("论坛管理"));
console.log(
  "PASS actual page bilingual markup, escaped user content, weighted labels and denied/loading content boundaries",
);
