import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { FilePlus2, Globe2, Home, KeyRound, Search, type LucideIcon } from "lucide-react";
import { useI18n } from "../shared/i18n/I18n";
import { BrandMark } from "../shared/branding/Branding";
import { LanguageSelector } from "../shared/i18n/LanguageSelector";
import "./Shell.css";

type CitizenNavItem = {
  to: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  end?: boolean;
};

export function Shell() {
  const { lang, t } = useI18n();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const authorityId = searchParams.get("authority_id");
  const scopeQuery = authorityId ? `?authority_id=${encodeURIComponent(authorityId)}` : "";

  const items = useMemo<CitizenNavItem[]>(
    () => [
      {
        to: `/${scopeQuery}`,
        label: t("home"),
        shortLabel: lang === "ar" ? "الرئيسية" : "Home",
        icon: Home,
        end: true,
      },
      {
        to: `/complaints/new${scopeQuery}`,
        label: t("submit"),
        shortLabel: lang === "ar" ? "تقديم" : "Submit",
        icon: FilePlus2,
      },
      {
        to: `/track${scopeQuery}`,
        label: t("track"),
        shortLabel: lang === "ar" ? "متابعة" : "Track",
        icon: Search,
      },
      {
        to: `/public${scopeQuery}`,
        label: t("public"),
        shortLabel: lang === "ar" ? "الشفافية" : "Public",
        icon: Globe2,
      },
      {
        to: "/access",
        label: lang === "ar" ? "استعادة الوصول" : "Recover access",
        shortLabel: lang === "ar" ? "وصولي" : "Access",
        icon: KeyRound,
      },
    ],
    [lang, scopeQuery, t],
  );

  const activeKey = useMemo(() => {
    const path = location.pathname;
    if (path === "/") return items[0].to;
    const match = items.find((item) => {
      const base = item.to.split("?")[0];
      return base !== "/" && (path === base || path.startsWith(`${base}/`));
    });
    return match?.to ?? "";
  }, [items, location.pathname]);

  const navRef = useRef<HTMLElement>(null);
  const navItemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [navPill, setNavPill] = useState({ x: 0, w: 0, ready: false });

  const dockRef = useRef<HTMLElement>(null);
  const dockItemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [dockPill, setDockPill] = useState({ x: 0, w: 0, ready: false });

  useLayoutEffect(() => {
    const nav = navRef.current;
    const active = navItemRefs.current[activeKey];
    if (!nav || !active) {
      setNavPill((prev) => ({ ...prev, ready: false }));
      return;
    }
    const update = () => {
      setNavPill({ x: active.offsetLeft, w: active.offsetWidth, ready: true });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    observer.observe(active);
    return () => observer.disconnect();
  }, [activeKey, items]);

  useLayoutEffect(() => {
    const dock = dockRef.current;
    const active = dockItemRefs.current[activeKey];
    if (!dock || !active) {
      setDockPill((prev) => ({ ...prev, ready: false }));
      return;
    }
    const update = () => {
      setDockPill({ x: active.offsetLeft, w: active.offsetWidth, ready: true });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    observer.observe(active);
    return () => observer.disconnect();
  }, [activeKey, items]);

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
            ref={navRef}
            className="nav citizen-nav"
            aria-label={lang === "ar" ? "التنقل الرئيسي" : "Main navigation"}
          >
            <span
              aria-hidden="true"
              className="citizen-nav-pill"
              style={{
                transform: `translateX(${navPill.x}px)`,
                width: navPill.w,
                opacity: navPill.ready ? 1 : 0,
              }}
            />
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                ref={(el) => {
                  navItemRefs.current[item.to] = el;
                }}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="shell main citizen-main">
        <Outlet />
      </main>

      <nav
        ref={dockRef}
        className="mobile-dock"
        aria-label={lang === "ar" ? "شريط التنقل السريع" : "Quick navigation"}
      >
        <span
          aria-hidden="true"
          className="mobile-dock-pill"
          style={{
            transform: `translateX(${dockPill.x}px)`,
            width: dockPill.w,
            opacity: dockPill.ready ? 1 : 0,
          }}
        />
        {items.map(({ to, shortLabel, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            ref={(el) => {
              dockItemRefs.current[to] = el;
            }}
            className={({ isActive }) => `mobile-dock-item${isActive ? " active" : ""}`}
          >
            <Icon size={19} aria-hidden="true" />
            <span>{shortLabel}</span>
          </NavLink>
        ))}
      </nav>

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
