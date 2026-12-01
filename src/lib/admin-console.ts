import { supabase } from "@/integrations/supabase/client";
export type AdminOverview = {
  users: number;
  new_users: number;
  logs: number;
  dives: number;
  public_posts: number;
  hidden_posts: number;
  unread_feedback: number;
  generated_at: string;
};
export type AdminUser = {
  id: string;
  email: string | null;
  display_name: string | null;
  created_at: string;
  confirmed: boolean;
  logs: number;
  dives: number;
  posts: number;
};
export type AdminPost = {
  id: string;
  title: string;
  body: string;
  author_name: string;
  created_at: string;
  hidden: boolean;
  reason: string | null;
  moderated_at: string | null;
};
export type AdminEvent = {
  id: number;
  post_id: string;
  actor_id: string | null;
  hidden: boolean;
  reason: string;
  created_at: string;
};
export type AdminPage<T> = { total: number; rows: T[] };
export class AdminError extends Error {
  constructor(public code: "account" | "load" | "conflict") {
    super(code);
  }
}
async function account(expected: string) {
  const { data, error } = await supabase.auth.getSession();
  if (error || !expected || data.session?.user.id !== expected) throw new AdminError("account");
}
export async function adminRead(
  expected: string,
  section: "overview" | "users" | "posts" | "events",
  search = "",
  page = 0,
  filter = "all",
) {
  await account(expected);
  if (!Number.isInteger(page) || page < 0 || page > 100000) throw new AdminError("load");
  const args =
    section === "overview"
      ? {}
      : section === "events"
        ? { p_page: page }
        : section === "users"
          ? { p_page: page, p_search: search.trim().slice(0, 120) }
          : { p_page: page, p_search: search.trim().slice(0, 120), p_filter: filter };
  const result = await supabase.rpc(`admin_${section}`, args);
  await account(expected);
  if (result.error || !result.data) throw new AdminError("load");
  return result.data as unknown as AdminOverview | AdminPage<AdminUser | AdminPost | AdminEvent>;
}
export async function moderatePost(expected: string, post: AdminPost, reason: string) {
  await account(expected);
  const result = await supabase.rpc("admin_moderate_post", {
    p_id: post.id,
    p_expected: post.hidden,
    p_hidden: !post.hidden,
    p_reason: reason.trim(),
  });
  await account(expected);
  if (result.error) throw new AdminError(result.error.code === "40001" ? "conflict" : "load");
}
