import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { translateUiText } from "./dictionary";

type LanguageCode = string;
type LanguageInfo = { code: string; name: string; direction: "rtl" | "ltr" };
const words = {
  ar: {
    home: "الرئيسية",
    submit: "تقديم شكوى",
    track: "متابعة شكوى",
    public: "الشفافية العامة",
    staff: "بوابة الموظفين",
    login: "دخول الموظفين",
    overview: "خدمة تحفظ حقك وتوضح ما يحدث",
    language: "English",
    loading: "جارٍ التحميل",
    retry: "إعادة المحاولة",
    empty: "لا توجد نتائج ضمن هذه المعايير",
    error: "تعذر تحميل البيانات",
    back: "العودة",
    search: "بحث",
    refresh: "تحديث",
    logout: "تسجيل الخروج",
    status: "الحالة",
    title: "العنوان",
    details: "التفاصيل",
    category: "التصنيف",
    directorate: "الجهة",
    date: "التاريخ",
    save: "حفظ",
    cancel: "إلغاء",
    send: "إرسال",
    actions: "إجراءات",
    private: "خاصة",
    publicLabel: "منشورة للعامة",
    pending: "جديدة",
    inProgress: "قيد المعالجة",
    resolved: "تمت المعالجة",
    rejected: "مرفوضة",
  },
  en: {
    home: "Home",
    submit: "Submit a complaint",
    track: "Track a complaint",
    public: "Public transparency",
    staff: "Staff portal",
    login: "Staff sign in",
    overview: "A service that protects your voice and shows what happens next",
    language: "العربية",
    loading: "Loading",
    retry: "Try again",
    empty: "No results for these filters",
    error: "Could not load this information",
    back: "Back",
    search: "Search",
    refresh: "Refresh",
    logout: "Sign out",
    status: "Status",
    title: "Title",
    details: "Details",
    category: "Category",
    directorate: "Directorate",
    date: "Date",
    save: "Save",
    cancel: "Cancel",
    send: "Send",
    actions: "Actions",
    private: "Private",
    publicLabel: "Published",
    pending: "New",
    inProgress: "In progress",
    resolved: "Resolved",
    rejected: "Rejected",
  },
};
type Dict = typeof words.ar;
const Context = createContext<{
  lang: LanguageCode;
  t: (key: keyof Dict) => string;
  tText: (source: string) => string;
  setLang: (code: LanguageCode) => void;
}>({ lang: "ar", t: (key) => words.ar[key], tText: (source) => source, setLang: () => {} });
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>(() => localStorage.getItem("shakwa-language") || "ar");
  const [directions, setDirections] = useState<Record<string, "rtl" | "ltr">>({ ar: "rtl", en: "ltr" });
  const [uiTranslations, setUiTranslations] = useState<Record<string, string>>({});
  const setLang = useCallback((code: LanguageCode) => {
    localStorage.setItem("shakwa-language", code);
    setLangState(code);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/languages", { signal: controller.signal })
      .then((response) => response.ok ? response.json() as Promise<LanguageInfo[]> : [])
      .then((items) => {
        const active = Object.fromEntries(items.map((item) => [item.code, item.direction])) as Record<string, "rtl" | "ltr">;
        setDirections((current) => ({ ...current, ...active }));
        if (items.length && !items.some((item) => item.code === lang)) setLang("ar");
      })
      .catch(() => {});
    return () => controller.abort();
  }, [lang]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/v1/ui-translations?language=${encodeURIComponent(lang)}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : { translations: {} })
      .then((data: { translations?: Record<string, string> }) => setUiTranslations(data.translations ?? {}))
      .catch(() => setUiTranslations({}));
    return () => controller.abort();
  }, [lang]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = directions[lang] ?? (lang === "ar" ? "rtl" : "ltr");
  }, [directions, lang]);

  const value = useMemo(() => ({
    lang,
    t: (key: keyof Dict) => uiTranslations[words.ar[key]]
      ?? (lang === "en" ? words.en[key] : words.ar[key]),
    tText: (source: string) => uiTranslations[source]
      ?? translateUiText(source, lang === "en" ? "en" : "ar"),
    setLang,
  }), [lang, setLang, uiTranslations]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useI18n = () => useContext(Context);
