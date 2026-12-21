import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getIntlLocale, translate } from "../i18n/translations.js";

export const DEFAULT_PREFS = {
  lang: "en",
  theme: "system",
  reduceMotion: false
};

export function prefsStorageKey(userId) {
  return `vansaathi-prefs:${userId || "anon"}`;
}

export function readPrefs(userId) {
  if (!userId) return { ...DEFAULT_PREFS };
  try {
    const raw = JSON.parse(localStorage.getItem(prefsStorageKey(userId)));
    if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
    return {
      lang: ["en", "hi", "gu"].includes(raw.lang) ? raw.lang : "en",
      theme: ["system", "light", "dark"].includes(raw.theme) ? raw.theme : "system",
      reduceMotion: Boolean(raw.reduceMotion)
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writePrefs(userId, prefs) {
  if (!userId) return;
  try {
    localStorage.setItem(prefsStorageKey(userId), JSON.stringify(prefs));
  } catch {}
}

export const PrefsContext = createContext({
  prefs: DEFAULT_PREFS,
  lang: "en",
  intlLocale: "en-IN",
  t: (key, vars) => translate("en", key, vars),
  setPref: () => {}
});

export function usePrefsState(userId) {
  const [prefs, setPrefs] = useState(() => readPrefs(userId));

  useEffect(() => {
    setPrefs(readPrefs(userId));
  }, [userId]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = prefs.lang;
    if (prefs.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", prefs.theme);
    if (prefs.reduceMotion) root.setAttribute("data-reduce-motion", "true");
    else root.removeAttribute("data-reduce-motion");
  }, [prefs]);

  const setPref = useCallback(
    (key, value) => {
      setPrefs((prev) => {
        const next = { ...prev, [key]: value };
        writePrefs(userId, next);
        return next;
      });
    },
    [userId]
  );

  return useMemo(
    () => ({
      prefs,
      lang: prefs.lang,
      intlLocale: getIntlLocale(prefs.lang),
      t: (key, vars) => translate(prefs.lang, key, vars),
      setPref
    }),
    [prefs, setPref]
  );
}

export function usePrefs() {
  return useContext(PrefsContext);
}
