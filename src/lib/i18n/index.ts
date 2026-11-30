"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import en from "./en.json";
import hi from "./hi.json";

/**
 * Supported locales. Structured as a flat dictionary map so Tamil (ta),
 * Kannada (kn), Marathi (mr), Bengali (bn), and Telugu (te) can be added
 * simply by dropping `<lang>.json` and registering it below.
 */
export type SupportedLocale = "en" | "hi";

export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  en: "English",
  hi: "हिन्दी",
};

const DICTIONARIES: Record<SupportedLocale, typeof en> = {
  en,
  hi,
};

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (loc: SupportedLocale) => void;
  t: (path: string) => string;
  dict: typeof en;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "en",
  setLocale: () => {},
  t: (p) => p,
  dict: en,
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>("en");

  useEffect(() => {
    const saved = localStorage.getItem("hunar_lang") as SupportedLocale | null;
    if (saved && DICTIONARIES[saved]) {
      setLocaleState(saved);
    }
  }, []);

  const setLocale = (loc: SupportedLocale) => {
    setLocaleState(loc);
    if (typeof window !== "undefined") {
      localStorage.setItem("hunar_lang", loc);
    }
  };

  const t = (path: string): string => {
    const parts = path.split(".");
    let cur: unknown = DICTIONARIES[locale];
    for (const part of parts) {
      if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        return path;
      }
    }
    return typeof cur === "string" ? cur : path;
  };

  return React.createElement(
    I18nContext.Provider,
    { value: { locale, setLocale, t, dict: DICTIONARIES[locale] } },
    children
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
