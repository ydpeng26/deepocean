import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useFeedbackAdmin } from "@/hooks/useFeedbackAdmin";
import { useLanguage } from "@/i18n/LanguageProvider";
import {
  adminRead,
  moderatePost,
  AdminError,
  type AdminOverview,
  type AdminPage,
  type AdminUser,
  type AdminPost,
  type AdminEvent,
} from "@/lib/admin-console";
import "@/styles/admin-console.css";
export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [{ title: "Administration · SupDiver" }, { name: "robots", content: "noindex,nofollow" }],
  }),
  component: AdminConsole,
});
type Section = "overview" | "users" | "posts" | "events";
export function AdminConsole() {
  const { user } = Route.useRouteContext();
  const { language } = useLanguage();
  const en = language === "en";
  const t = (zh: string, english: string) => (en ? english : zh);
  const admin = useFeedbackAdmin(user.id);
  const [section, setSection] = useState<Section>("overview");
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    owner: string;
    key: string;
    value: AdminOverview | AdminPage<AdminUser | AdminPost | AdminEvent>;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [target, setTarget] = useState<AdminPost | null>(null);
  const [reason, setReason] = useState("");
  const actionLock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const key = JSON.stringify([section, page, search, filter, revision]);
  useEffect(() => {
    let active = true;
    setResult(null);
    setError("");
    if (admin.data !== true || admin.isError) return;
    void adminRead(user.id, section, search, page, filter)
      .then((value) => {
        if (active) {
          if ("total" in value && page > 0 && page * 20 >= value.total) {
            setPage(0);
            return;
          }
          setResult({ owner: user.id, key, value });
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof AdminError ? e.code : "load");
      });
    return () => {
      active = false;
    };
  }, [user.id, admin.data, admin.isError, key]);
  const data = result?.owner === user.id && result.key === key ? result.value : null;
  const list = data && "rows" in data ? data : null;
  const stats = data && "users" in data ? data : null;
  const tabs: [Section, string][] = [
    ["overview", t("数据总览", "Overview")],
    ["users", t("用户查询", "Users")],
    ["posts", t("论坛管理", "Forum")],
    ["events", t("操作记录", "Activity")],
  ];
  const date = (value: string) => new Date(value).toLocaleString(en ? "en-GB" : "zh-CN");
  async function save() {
    if (!target || actionLock.current || !reason.trim()) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await moderatePost(user.id, target, reason);
      if (alive.current) {
        setTarget(null);
        setReason("");
        setRevision((v) => v + 1);
        setNotice(t("操作已保存。", "Change saved."));
      }
    } catch (e) {
      if (alive.current) {
        setError(e instanceof AdminError ? e.code : "load");
        setTarget(null);
        setResult(null);
      }
    } finally {
      actionLock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <main className="do-admin-console">
      <aside>
        <p className="do-admin-eyebrow">SUPDIVER / ADMIN</p>
        <h1>{t("管理后台", "Administration")}</h1>
        <nav aria-label={t("后台导航", "Admin navigation")}>
          {tabs.map(([id, label]) => (
            <button
              key={id}
              aria-current={section === id ? "page" : undefined}
              disabled={busy}
              onClick={() => {
                setSection(id);
                setPage(0);
                setDraft("");
                setSearch("");
                setFilter("all");
                setTarget(null);
                setNotice("");
              }}
            >
              {label}
            </button>
          ))}
          <Link to="/admin-inbox">{t("用户反馈", "User feedback")}</Link>
          <Link to="/dives">← {t("返回网站", "Back to website")}</Link>
        </nav>
      </aside>
      <section className="do-admin-workspace">
        <header>
          <div>
            <p className="do-admin-eyebrow">{t("网站运营", "SITE OPERATIONS")}</p>
            <h2>{tabs.find((x) => x[0] === section)?.[1]}</h2>
          </div>
          <button
            disabled={busy}
            onClick={() => {
              void admin.refetch();
              setRevision((v) => v + 1);
            }}
          >
            {t("刷新数据", "Refresh")}
          </button>
        </header>
        {admin.isPending ? (
          <p role="status">{t("正在核对权限…", "Checking access…")}</p>
        ) : admin.isError ? (
          <p role="alert">
            {t("无法核对权限，请刷新重试。", "Unable to verify access. Please refresh.")}
          </p>
        ) : admin.data !== true ? (
          <p role="alert">
            {t("此账号没有管理员权限。", "This account does not have administrator access.")}
          </p>
        ) : (
          <>
            {error && (
              <p role="alert">
                {error === "conflict"
                  ? t("帖子状态已被更改，请刷新后重试。", "Post changed. Refresh and try again.")
                  : error === "account"
                    ? t("登录账号已变化，请重新登录。", "Account changed. Please sign in again.")
                    : t(
                        "加载或保存失败，请刷新重试。",
                        "Unable to load or save. Please refresh and retry.",
                      )}
              </p>
            )}
            {notice && <p role="status">{notice}</p>}
            {section === "overview" && stats && (
              <>
                <div className="do-admin-metrics">
                  {(
                    [
                      ["users", t("注册用户", "Registered users")],
                      ["new_users", t("近7天新增用户", "New users · 7 days")],
                      ["logs", t("潜水日志篇数", "Dive log entries")],
                      ["dives", t("实际潜水次数", "Recorded dives")],
                      [
                        "public_posts",
                        t("公开帖子总数（含隐藏）", "Public posts · including hidden"),
                      ],
                      ["hidden_posts", t("已隐藏帖子", "Hidden posts")],
                      ["unread_feedback", t("未读反馈", "Unread feedback")],
                    ] as [keyof AdminOverview, string][]
                  ).map(([id, label]) => (
                    <article key={id}>
                      <p>{label}</p>
                      <strong>{Number(stats[id]).toLocaleString(en ? "en-GB" : "zh-CN")}</strong>
                    </article>
                  ))}
                </div>
                <p className="do-admin-muted">
                  {t(
                    "统计包含当前数据库中的记录；模糊记录按填写的潜水次数累计。注册用户不含匿名账号和已删除账号。",
                    "Counts cover stored records; summary entries contribute their recorded number of dives. Anonymous and deleted accounts are excluded.",
                  )}
                </p>
                <p className="do-admin-muted">
                  {t("更新于", "Updated")} {date(stats.generated_at)}
                </p>
                <Link to="/admin-inbox" className="do-admin-primary">
                  {t("处理用户反馈", "Review user feedback")} →
                </Link>
              </>
            )}
            {(section === "users" || section === "posts") && (
              <form
                className="do-admin-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  setSearch(draft.trim());
                  setPage(0);
                  setRevision((v) => v + 1);
                }}
              >
                <label>
                  {section === "users"
                    ? t("搜索昵称、邮箱或完整用户ID", "Search name, email or full user ID")
                    : t("搜索帖子标题或正文", "Search post title or text")}
                  <input
                    value={draft}
                    maxLength={120}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={busy}
                  />
                </label>
                {section === "posts" && (
                  <label>
                    {t("显示状态", "Visibility")}
                    <select
                      value={filter}
                      disabled={busy}
                      onChange={(e) => {
                        setFilter(e.target.value);
                        setPage(0);
                        setTarget(null);
                      }}
                    >
                      <option value="all">{t("全部", "All")}</option>
                      <option value="visible">{t("正常显示", "Visible")}</option>
                      <option value="hidden">{t("已隐藏", "Hidden")}</option>
                    </select>
                  </label>
                )}
                <button disabled={busy}>{t("搜索", "Search")}</button>
              </form>
            )}
            {!data && !error && <p role="status">{t("正在加载…", "Loading…")}</p>}
            {list && (
              <>
                <p className="do-admin-muted">
                  {t("共", "Total")} {list.total} {t("条", "records")}
                </p>
                {!list.rows.length ? (
                  <p>{t("暂无匹配记录。", "No matching records.")}</p>
                ) : section === "users" ? (
                  <div className="do-admin-table-wrap">
                    <table>
                      <thead>
                        <tr>
                          {[
                            t("用户", "User"),
                            t("邮箱", "Email"),
                            t("注册时间", "Registered"),
                            t("日志 / 潜水次数", "Logs / dives"),
                            t("公开帖子", "Public posts"),
                          ].map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(list.rows as AdminUser[]).map((row) => (
                          <tr key={row.id}>
                            <td>
                              <b>{row.display_name || t("未设置昵称", "Unnamed")}</b>
                              <small>{row.id}</small>
                            </td>
                            <td>
                              {row.email || "—"}
                              <small>
                                {row.confirmed
                                  ? t("邮箱已验证", "Email verified")
                                  : t("邮箱未验证", "Email unverified")}
                              </small>
                            </td>
                            <td>{date(row.created_at)}</td>
                            <td>
                              {row.logs} / {row.dives}
                            </td>
                            <td>{row.posts}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : section === "posts" ? (
                  <ol className="do-admin-posts">
                    {(list.rows as AdminPost[]).map((post) => (
                      <li key={post.id}>
                        <div className="do-admin-post-heading">
                          <h3>{post.title}</h3>
                          <span
                            className={post.hidden ? "do-admin-badge is-hidden" : "do-admin-badge"}
                          >
                            {post.hidden ? t("已隐藏", "Hidden") : t("正常显示", "Visible")}
                          </span>
                        </div>
                        <p className="do-admin-muted">
                          {post.author_name} · {date(post.created_at)}
                        </p>
                        <details>
                          <summary>{t("查看正文", "Read post")}</summary>
                          <p className="do-admin-body">{post.body}</p>
                        </details>
                        {post.reason && (
                          <p className="do-admin-muted">
                            {t("最近操作原因：", "Last reason: ")}
                            {post.reason}
                          </p>
                        )}
                        <button
                          disabled={busy}
                          onClick={() => {
                            setTarget(post);
                            setReason("");
                            setNotice("");
                          }}
                        >
                          {post.hidden ? t("恢复显示", "Restore") : t("隐藏帖子", "Hide post")}
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <ol className="do-admin-posts">
                    {(list.rows as AdminEvent[]).map((event) => (
                      <li key={event.id}>
                        <b>
                          {event.hidden
                            ? t("隐藏帖子", "Post hidden")
                            : t("恢复帖子", "Post restored")}
                        </b>
                        <p className="do-admin-body">{event.reason}</p>
                        <p className="do-admin-muted">
                          {date(event.created_at)}
                          <br />
                          {t("帖子：", "Post: ")}
                          {event.post_id}
                          <br />
                          {t("操作人：", "Administrator: ")}
                          {event.actor_id || t("已注销账号", "Deleted account")}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
                <nav className="do-admin-pagination" aria-label={t("分页", "Pagination")}>
                  <button disabled={busy || page === 0} onClick={() => setPage((v) => v - 1)}>
                    {t("上一页", "Previous")}
                  </button>
                  <span>
                    {page + 1} / {Math.max(1, Math.ceil(list.total / 20))}
                  </span>
                  <button
                    disabled={busy || (page + 1) * 20 >= list.total}
                    onClick={() => setPage((v) => v + 1)}
                  >
                    {t("下一页", "Next")}
                  </button>
                </nav>
              </>
            )}
            {target && (
              <section
                role="region"
                aria-label={t("确认管理操作", "Confirm moderation")}
                className="do-admin-confirm"
              >
                <h3>
                  {target.hidden ? t("恢复帖子", "Restore post") : t("隐藏帖子", "Hide post")}：
                  {target.title}
                </h3>
                <p>
                  {target.hidden
                    ? t(
                        "恢复后，公开帖子将重新对用户显示。",
                        "The public post will become visible again.",
                      )
                    : t(
                        "隐藏后，普通用户将无法读取此帖及其评论。",
                        "Members will no longer be able to read this post or its comments.",
                      )}
                </p>
                <label>
                  {t("操作原因（必填）", "Reason (required)")}
                  <textarea
                    value={reason}
                    maxLength={500}
                    disabled={busy}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <div>
                  <button disabled={busy || !reason.trim()} onClick={() => void save()}>
                    {busy ? t("保存中…", "Saving…") : t("确认", "Confirm")}
                  </button>
                  <button disabled={busy} onClick={() => setTarget(null)}>
                    {t("取消", "Cancel")}
                  </button>
                </div>
              </section>
            )}
          </>
        )}
      </section>
    </main>
  );
}
