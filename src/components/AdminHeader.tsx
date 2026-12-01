import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Languages, LogOut } from "lucide-react";
import { useLanguage } from "@/i18n/LanguageProvider";
import { supabase } from "@/integrations/supabase/client";
import "@/styles/admin-header.css";

export function AdminHeader() {
  const { language, toggleLanguage } = useLanguage();
  const navigate = useNavigate();
  const en = language === "en";
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function signOut() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      await navigate({ to: "/auth", search: { next: "/admin" } });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <header className="do-admin-header">
      <div className="do-admin-header-inner">
        <Link
          to="/admin"
          className="do-admin-brand"
          aria-label={en ? "SupDiver administration" : "SupDiver 管理后台"}
        >
          <img src="/images/supdiver-wave-mark.svg" alt="" />
          <span>
            SupDiver <small>{en ? "Administration" : "管理后台"}</small>
          </span>
        </Link>
        <div className="do-admin-header-actions">
          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={en ? "切换到中文" : "Switch to English"}
          >
            <Languages aria-hidden="true" />
            {en ? "中文" : "EN"}
          </button>
          <button type="button" disabled={busy} onClick={() => void signOut()}>
            <LogOut aria-hidden="true" />
            {busy ? (en ? "Signing out…" : "退出中…") : en ? "Sign out" : "退出登录"}
          </button>
        </div>
      </div>
      {failed && (
        <p role="alert">{en ? "Unable to sign out. Please try again." : "退出失败，请重试。"}</p>
      )}
    </header>
  );
}
