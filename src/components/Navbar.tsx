"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Briefcase,
  ClipboardList,
  Download,
  Globe,
  HelpCircle,
  Home,
  LogOut,
  PlusCircle,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { useApp } from "@/lib/app-context";
import { useI18n, LOCALE_LABELS, type SupportedLocale } from "@/lib/i18n";

interface NotifItem {
  id: string;
  title: string;
  body: string;
  link?: string | null;
  is_read: number;
  created_at: string;
}

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, unreadNotifications, demoMode, setDemoMode, refreshMe, canInstallPwa, triggerPwaInstall, pushToast } =
    useApp();
  const { locale, setLocale, t } = useI18n();
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<NotifItem[]>([]);

  const handleToggleNotifs = async () => {
    if (!notifOpen && user) {
      const res = await fetch("/api/notifications", { credentials: "include" });
      const data = await res.json();
      setNotifs(data.notifications || []);
      await fetch("/api/notifications/read", { method: "POST", credentials: "include" });
      refreshMe();
    }
    setNotifOpen((v) => !v);
  };

  const handleSwitchRole = async () => {
    if (!user) return;
    const nextRole = user.role === "worker" ? "customer" : "worker";
    const res = await fetch("/api/auth/switch-role", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ role: nextRole }),
    });
    if (res.ok) {
      await refreshMe();
      pushToast({ title: `Switched to ${nextRole} mode`, tone: "success" });
      router.push(nextRole === "worker" ? "/worker" : "/book");
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    await refreshMe();
    router.push("/");
  };

  const isWorkerArea = pathname?.startsWith("/worker");
  const isAdminArea = pathname?.startsWith("/admin");

  return (
    <>
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-2">
          <Link href="/" className="shrink-0">
            <BrandLogo size="sm" />
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-600">
            <Link href="/" className={`hover:text-gray-900 ${pathname === "/" ? "text-gray-900 font-semibold" : ""}`}>
              {t("nav.home")}
            </Link>
            <Link href="/book" className={`hover:text-gray-900 ${pathname === "/book" ? "text-gray-900 font-semibold" : ""}`}>
              {t("nav.book")}
            </Link>
            <Link
              href="/bookings"
              className={`hover:text-gray-900 ${pathname?.startsWith("/bookings") ? "text-gray-900 font-semibold" : ""}`}
            >
              {t("nav.bookings")}
            </Link>
            <Link
              href="/worker"
              className={`hover:text-gray-900 ${isWorkerArea ? "text-gray-900 font-semibold" : ""}`}
            >
              {t("nav.worker")}
            </Link>
            <Link
              href="/support"
              className={`hover:text-gray-900 ${pathname === "/support" ? "text-gray-900 font-semibold" : ""}`}
            >
              {t("nav.support")}
            </Link>
            <Link
              href="/admin"
              className={`hover:text-gray-900 ${isAdminArea ? "text-gray-900 font-semibold" : ""}`}
            >
              {t("nav.admin")}
            </Link>
          </nav>

          {/* Controls */}
          <div className="flex items-center gap-2">
            {/* Demo Mode Toggle */}
            <button
              type="button"
              onClick={() => {
                setDemoMode(!demoMode);
                pushToast({
                  title: !demoMode ? "Demo Mode Enabled" : "Demo Mode Disabled",
                  body: !demoMode
                    ? "You can simulate worker acceptance & tracking solo."
                    : "Using live multi-device worker matching.",
                  tone: "info",
                });
              }}
              className={`hidden sm:inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold border transition ${
                demoMode
                  ? "bg-amber-50 text-amber-700 border-amber-300"
                  : "bg-slate-100 text-slate-600 border-slate-200"
              }`}
              title="Toggle Demo Mode for solo end-to-end testing"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {demoMode ? "Demo ON" : "Demo OFF"}
            </button>

            {/* Language Switcher */}
            <button
              type="button"
              onClick={() => setLocale(locale === "en" ? "hi" : ("en" as SupportedLocale))}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              aria-label="Switch language"
            >
              <Globe className="w-3.5 h-3.5 text-gray-900" />
              {LOCALE_LABELS[locale === "en" ? "hi" : "en"]}
            </button>

            {canInstallPwa && (
              <button
                type="button"
                onClick={triggerPwaInstall}
                className="inline-flex items-center gap-1 rounded-full bg-gray-100 text-gray-900 border border-gray-200 px-2.5 py-1.5 text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                Install
              </button>
            )}

            {user ? (
              <>
                {/* Notifications Bell */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={handleToggleNotifs}
                    className="relative p-2 rounded-full hover:bg-slate-100 text-slate-700"
                    aria-label="Notifications"
                  >
                    <Bell className="w-5 h-5" />
                    {unreadNotifications > 0 && (
                      <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-amber-400 text-gray-900 text-[10px] font-bold flex items-center justify-center">
                        {unreadNotifications > 9 ? "9+" : unreadNotifications}
                      </span>
                    )}
                  </button>

                  {notifOpen && (
                    <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-50">
                      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                        <span className="font-semibold text-sm">Notifications</span>
                        <button
                          type="button"
                          onClick={() => setNotifOpen(false)}
                          className="text-xs text-slate-500 hover:text-slate-700"
                        >
                          Close
                        </button>
                      </div>
                      <div className="max-h-72 overflow-y-auto space-y-2">
                        {notifs.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">No notifications yet.</p>
                        ) : (
                          notifs.map((n) => (
                            <Link
                              key={n.id}
                              href={n.link || "#"}
                              onClick={() => setNotifOpen(false)}
                              className="block rounded-xl p-2.5 hover:bg-slate-50 border border-slate-100"
                            >
                              <div className="text-xs font-semibold text-slate-900">{n.title}</div>
                              <div className="text-xs text-slate-600 mt-0.5">{n.body}</div>
                            </Link>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {user.role !== "admin" && (
                  <button
                    type="button"
                    onClick={handleSwitchRole}
                    className="hidden sm:inline-flex items-center gap-1 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-900 px-3 py-1.5 text-xs font-semibold"
                    title="One account works as Customer & Worker"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {user.role === "worker" ? t("nav.switchToCustomer") : t("nav.switchToWorker")}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  title="Logout"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{user.name.split(" ")[0]}</span>
                </button>
              </>
            ) : (
              <Link
                href="/auth"
                className="inline-flex items-center gap-1.5 rounded-xl bg-gray-900 hover:bg-gray-900 text-white px-4 py-2 text-xs sm:text-sm font-semibold shadow-sm"
              >
                <ShieldCheck className="w-4 h-4" />
                {t("nav.login")}
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-white border-t border-slate-200 flex items-center justify-around h-16 px-1">
        <Link
          href="/"
          className={`flex flex-col items-center gap-0.5 text-[11px] font-medium px-2 py-1 ${
            pathname === "/" ? "text-gray-900" : "text-slate-500"
          }`}
        >
          <Home className="w-5 h-5" />
          <span>{t("nav.home")}</span>
        </Link>
        <Link
          href="/book"
          className={`flex flex-col items-center gap-0.5 text-[11px] font-medium px-2 py-1 ${
            pathname === "/book" ? "text-amber-500" : "text-slate-600"
          }`}
        >
          <PlusCircle className="w-5 h-5" />
          <span>{t("nav.book")}</span>
        </Link>
        <Link
          href="/bookings"
          className={`flex flex-col items-center gap-0.5 text-[11px] font-medium px-2 py-1 ${
            pathname?.startsWith("/bookings") ? "text-gray-900" : "text-slate-500"
          }`}
        >
          <ClipboardList className="w-5 h-5" />
          <span>{t("nav.bookings")}</span>
        </Link>
        <Link
          href="/worker"
          className={`flex flex-col items-center gap-0.5 text-[11px] font-medium px-2 py-1 ${
            isWorkerArea ? "text-gray-900" : "text-slate-500"
          }`}
        >
          <Briefcase className="w-5 h-5" />
          <span>{t("nav.worker")}</span>
        </Link>
        <Link
          href="/support"
          className={`flex flex-col items-center gap-0.5 text-[11px] font-medium px-2 py-1 ${
            pathname === "/support" ? "text-gray-900" : "text-slate-500"
          }`}
        >
          <HelpCircle className="w-5 h-5" />
          <span>{t("nav.support")}</span>
        </Link>
      </nav>
    </>
  );
}
