import { useRouterState } from "@tanstack/react-router";
import { AdminHeader } from "@/components/AdminHeader";
import { MemberHeader } from "@/components/MemberHeader";

export function AuthenticatedHeader() {
  const administration = useRouterState({
    select: ({ location }) => {
      const path = location.pathname.replace(/\/+$/, "");
      return path === "/admin" || path === "/admin-inbox";
    },
  });
  return administration ? <AdminHeader /> : <MemberHeader />;
}
