import { Link, NavLink, Outlet, useSearchParams } from "react-router-dom";
import { useI18n } from "../shared/i18n/I18n";
import { BrandMark } from "../shared/branding/Branding";
import { LanguageSelector } from "../shared/i18n/LanguageSelector";
import "./Shell.css";

export function Shell() {
  const { lang, t } = useI18n();
  const [searchParams] = useSearchParams();
  const authorityId = searchParams.get("authority_id");
  const scopeQuery = authorityId ? `?authority_id=${encodeURIComponent(authorityId)}` : "";
  return (
    <div className="citizen-site">
      <header className="topbar">
        <div className="shell">
          <div className="topbar-inner citizen-topbar-inner">
            <Link to={`/${scopeQuery}`} className="brand citizen-brand">
              <span className="brand-mark">
                <BrandMark />
              </span>
              <span>
                {lang === "ar" ? "شكوى" : "SHAKWA"}
                <small>
                  {lang === "ar" ? "منصة الشكاوى الحكومية" : "Government complaints platform"}
                </small>
              </span>
            </Link>
            <LanguageSelector className="citizen-language-switch" />
          </div>
          <nav
            className="nav citizen-nav"
            aria-label={lang === "ar" ? "التنقل الرئيسي" : "Main navigation"}
          >
            <NavLink to={`/${scopeQuery}`} end>
              {t("home")}
            </NavLink>
            <NavLink to={`/complaints/new${scopeQuery}`}>{t("submit")}</NavLink>
            <NavLink to={`/track${scopeQuery}`}>{t("track")}</NavLink>
            <NavLink to={`/public${scopeQuery}`}>{t("public")}</NavLink>
            <NavLink to="/access">{lang === "ar" ? "استعادة الوصول" : "Recover access"}</NavLink>
          </nav>
        </div>
      </header>
      <main className="shell main citizen-main">
        <Outlet />
      </main>
      <footer className="footer citizen-footer">
        <div className="shell">
          <span className="citizen-footer-rule" aria-hidden="true" />
          <span>
            {lang === "ar"
              ? "شكوى — منصة الشكاوى الحكومية"
              : "SHAKWA — Government complaints service"}
          </span>
          <span className="citizen-footer-rule" aria-hidden="true" />
        </div>
      </footer>
    </div>
  );
}
