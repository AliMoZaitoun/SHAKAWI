import { Languages } from "lucide-react";
import { useResource } from "../api/hooks";
import type { Language } from "../api/types";
import { useI18n } from "./I18n";

export function LanguageSelector({ className = "" }: { className?: string }) {
  const { lang, setLang, tText } = useI18n();
  const query = useResource<Language[]>("/languages", lang);
  if (query.isLoading || query.error || !query.data) return null;
  const options = query.data.filter((item) => item.is_active !== false);
  if (options.length < 2) return null;
  if (options.length === 2) {
    const next = options.find((language) => language.code !== lang) ?? options[0];
    return (
      <button
        type="button"
        className={`language-selector ${className}`}
        aria-label={tText("تغيير اللغة إلى") + " " + next.name}
        title={next.name}
        onClick={() => setLang(next.code)}
      >
        <Languages size={16} aria-hidden="true" />
        <span>{next.name}</span>
      </button>
    );
  }
  return (
    <label className={`language-selector ${className}`}>
      <Languages size={16} aria-hidden="true" />
      <span className="sr-only">{tText("اللغة")}</span>
      <select value={lang} aria-label={tText("اللغة")} onChange={(event) => setLang(event.target.value)}>
        {options.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
      </select>
    </label>
  );
}
