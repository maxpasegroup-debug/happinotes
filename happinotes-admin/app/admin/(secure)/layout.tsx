"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "@/lib/api";
import AdminShell from "@/components/admin/AdminShell";

function SessionCheckingScreen() {
  return <main className="admin-entry" aria-busy="true">
    <div role="status" className="admin-entry-status">
      <div className="admin-entry-mark" aria-hidden="true">
        <span /><span /><span /><span /><span />
      </div>
      <p>Checking your admin session…</p>
    </div>
  </main>;
}

export default function SecureAdminLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [allowed, setAllowed] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      const token = window.localStorage.getItem("admin_token");
      if (!token) {
        router.replace("/admin/login");
        return;
      }
      try {
        const me = await apiRequest<{ user?: { role?: string } }>("/auth/me", "GET", undefined, token);
        if (me?.user?.role !== "admin") {
          window.localStorage.removeItem("admin_token");
          router.replace("/admin/login");
          return;
        }
        if (!cancelled) setAllowed(true);
      } catch {
        window.localStorage.removeItem("admin_token");
        router.replace("/admin/login");
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    run();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (checking) return <SessionCheckingScreen />;
  if (!allowed) return null;
  return <AdminShell>{children}</AdminShell>;
}
