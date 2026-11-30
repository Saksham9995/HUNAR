"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { io, type Socket } from "socket.io-client";
import type { UserDTO } from "./types";

interface ToastItem {
  id: string;
  title: string;
  body?: string;
  tone?: "info" | "success" | "error";
}

interface AppContextValue {
  user: UserDTO | null;
  loadingUser: boolean;
  unreadNotifications: number;
  demoMode: boolean;
  setDemoMode: (v: boolean) => void;
  socket: Socket | null;
  refreshMe: () => Promise<void>;
  pushToast: (t: Omit<ToastItem, "id">) => void;
  canInstallPwa: boolean;
  triggerPwaInstall: () => Promise<void>;
}

const AppContext = createContext<AppContextValue>({
  user: null,
  loadingUser: true,
  unreadNotifications: 0,
  demoMode: true,
  setDemoMode: () => {},
  socket: null,
  refreshMe: async () => {},
  pushToast: () => {},
  canInstallPwa: false,
  triggerPwaInstall: async () => {},
});

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [demoMode, setDemoModeState] = useState(true);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const pushToast = useCallback((t: Omit<ToastItem, "id">) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { ...t, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { credentials: "include" });
      const data = await res.json();
      setUser(data.user || null);
      setUnreadNotifications(data.unreadNotifications || 0);
    } catch {
      setUser(null);
    } finally {
      setLoadingUser(false);
    }
  }, []);

  const setDemoMode = (v: boolean) => {
    setDemoModeState(v);
    if (typeof window !== "undefined") {
      localStorage.setItem("hunar_demo_mode", v ? "1" : "0");
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedDemo = localStorage.getItem("hunar_demo_mode");
      if (savedDemo === "0") setDemoModeState(false);

      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      }

      const handler = (e: Event) => {
        e.preventDefault();
        setDeferredPrompt(e as BeforeInstallPromptEvent);
      };
      window.addEventListener("beforeinstallprompt", handler);
      return () => window.removeEventListener("beforeinstallprompt", handler);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    let active = true;
    let s: Socket | null = null;

    fetch("/api/health")
      .then((r) => r.json())
      .then((h) => {
        if (!active || h?.realtime === "polling") return;
        s = io({ path: "/socket.io", reconnectionAttempts: 3 });
        setSocket(s);
      })
      .catch(() => {});

    return () => {
      active = false;
      s?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!user || socket) return;
    const id = setInterval(() => {
      refreshMe();
    }, 15000);
    return () => clearInterval(id);
  }, [user, socket, refreshMe]);

  useEffect(() => {
    if (!socket || !user) return;
    socket.emit("auth:join", { userId: user.id, role: user.role });
    const onNotif = (n: { title: string; body: string }) => {
      setUnreadNotifications((c) => c + 1);
      pushToast({ title: n.title, body: n.body, tone: "info" });
    };
    socket.on("notification:new", onNotif);
    return () => {
      socket.off("notification:new", onNotif);
    };
  }, [socket, user, pushToast]);

  const triggerPwaInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  return (
    <AppContext.Provider
      value={{
        user,
        loadingUser,
        unreadNotifications,
        demoMode,
        setDemoMode,
        socket,
        refreshMe,
        pushToast,
        canInstallPwa: Boolean(deferredPrompt),
        triggerPwaInstall,
      }}
    >
      {children}
      {/* Toast Stack */}
      <div className="fixed bottom-20 right-4 z-[9999] flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-2xl px-4 py-3 shadow-xl border text-sm transition-all ${
              t.tone === "error"
                ? "bg-red-600 text-white border-red-700"
                : t.tone === "success"
                ? "bg-green-600 text-white border-green-700"
                : "bg-gray-900 text-white border-gray-800"
            }`}
          >
            <div className="font-semibold">{t.title}</div>
            {t.body && <div className="text-xs opacity-90 mt-0.5">{t.body}</div>}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  return useContext(AppContext);
}
