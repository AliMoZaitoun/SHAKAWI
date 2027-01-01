import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { NavLink, Link, Outlet, useLocation } from "react-router-dom";
import {
  BarChart3,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  History,
  LogOut,
  Menu,
  MessageSquareText,
  Shield,
  Settings2,
  Tags,
  UserRound,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useI18n } from "../shared/i18n/I18n";
import { LanguageSelector } from "../shared/i18n/LanguageSelector";
import { api } from "../shared/api/client";
import { useSession } from "../shared/api/hooks";
import { hasGlobalPermission, hasPermission } from "../features/employee/permissions";
import { StaffGate } from "../features/employee/StaffGate";
import { BrandMark } from "../shared/branding/Branding";
import "./EmployeeShell.css";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
};

function initialsOf(name?: string) {
  if (!name) return "SH";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function EmployeeShell() {
  const { lang, tText } = useI18n();
  const session = useSession();
  const location = useLocation();
  const [expanded, setExpanded] = useState(() => localStorage.getItem("rail-expanded") === "1");
  const [sheetOpen, setSheetOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [pill, setPill] = useState({ y: 0, h: 42, ready: false });

  const items = useMemo<NavItem[]>(() => {
    const list: NavItem[] = [];
    if (hasPermission(session.data, "complaints.view")) {
      list.push({ to: "/employee/complaints", label: tText("سجل الشكاوى"), icon: ClipboardList });
    }
    if (hasPermission(session.data, "reports.view")) {
      list.push({ to: "/employee/statistics", label: tText("الإحصائيات"), icon: BarChart3 });
    }
    list.push({ to: "/employee/account", label: tText("الحساب"), icon: UserRound });
    if (hasPermission(session.data, "directorates.manage")) {
      list.push({ to: "/employee/admin/directorates", label: tText("المديريات"), icon: Building2 });
    }
    if (hasPermission(session.data, "complaint_types.manage")) {
      list.push({
        to: "/employee/admin/complaint-types",
        label: tText("أنواع الشكاوى"),
        icon: Tags,
      });
    }
    if (hasPermission(session.data, "authority.settings.manage")) {
      list.push({
        to: "/employee/admin/authority-settings",
        label: tText("الإعدادات"),
        icon: Settings2,
      });
    }
    list.push({ to: "/employee/help", label: tText("دليل الاستخدام"), icon: MessageSquareText });
    if (hasPermission(session.data, "employees.manage")) {
      list.push({ to: "/employee/admin/employees", label: tText("الموظفون"), icon: UsersRound });
    }
    if (hasGlobalPermission(session.data, "rbac.manage")) {
      list.push({
        to: "/employee/admin/roles",
        label: tText("الأدوار والصلاحيات"),
        icon: Shield,
      });
    }
    if (hasGlobalPermission(session.data, "audit.view")) {
      list.push({ to: "/employee/admin/audit", label: tText("سجل التدقيق"), icon: History });
    }
    return list;
  }, [session.data, tText]);

  const activeTo = useMemo(() => {
    const match = items.find(
      (item) => location.pathname === item.to || location.pathname.startsWith(`${item.to}/`),
    );
    return match?.to ?? "";
  }, [items, location.pathname]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const active = itemRefs.current[activeTo];
    if (!nav || !active) {
      setPill((prev) => ({ ...prev, ready: false }));
      return;
    }
    const update = () => {
      setPill({ y: active.offsetTop, h: active.offsetHeight, ready: true });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    observer.observe(active);
    return () => observer.disconnect();
  }, [activeTo, expanded, items]);

  const dockItems = items.slice(0, 4);
  const CollapseIcon =
    lang === "ar" ? (expanded ? ChevronRight : ChevronLeft) : expanded ? ChevronLeft : ChevronRight;

  const dockRef = useRef<HTMLElement>(null);
  const dockItemRefs = useRef<Record<string, HTMLElement | null>>({});
  const [dockPill, setDockPill] = useState({ x: 0, w: 0, ready: false });
  const activeDockKey = sheetOpen
    ? "__more__"
    : dockItems.some((item) => item.to === activeTo)
      ? activeTo
      : "__more__";

  useLayoutEffect(() => {
    const dock = dockRef.current;
    const active = dockItemRefs.current[activeDockKey];
    if (!dock || !active) {
      setDockPill((prev) => ({ ...prev, ready: false }));
      return;
    }
    const update = () => {
      const dockRect = dock.getBoundingClientRect();
      const activeRect = active.getBoundingClientRect();
      setDockPill({
        x: activeRect.left - dockRect.left,
        w: activeRect.width,
        ready: activeRect.width > 0,
      });
    };
    const frame = requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    observer.observe(active);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [activeDockKey, location.pathname, dockItems.length]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    window.location.assign("/");
  }

  function toggleExpanded() {
    setExpanded((prev) => {
      const next = !prev;
      localStorage.setItem("rail-expanded", next ? "1" : "0");
      return next;
    });
  }

  return (
    <StaffGate required={null}>
      <div className="employee-portal">
        <header className="topbar">
          <div className="shell">
            <div className="topbar-inner">
              <Link to="/employee/complaints" className="brand">
                <span className="brand-mark">
                  <BrandMark />
                </span>
                <span>
                  {lang === "ar" ? "شكوى" : "Shakwa"}
                  <small>{lang === "ar" ? "بوابة الموظفين" : "Staff portal"}</small>
                </span>
              </Link>
              <LanguageSelector className="employee-language-switch" />
            </div>
          </div>
        </header>

        <main className="shell main">
          <div className="rail-workspace">
            <aside className={`rail-sidebar${expanded ? " expanded" : ""}`}>
              <div className="rail-top">
                <div className="rail-avatar" title={session.data?.full_name}>
                  {initialsOf(session.data?.full_name)}
                </div>
                {expanded && (
                  <div className="rail-user-meta">
                    <small>{lang === "ar" ? "الحساب النشط" : "Active account"}</small>
                    <strong>{session.data?.full_name}</strong>
                  </div>
                )}
                <button
                  type="button"
                  className="rail-toggle"
                  onClick={toggleExpanded}
                  aria-label={
                    expanded
                      ? lang === "ar"
                        ? "طي القائمة"
                        : "Collapse navigation"
                      : lang === "ar"
                        ? "توسيع القائمة"
                        : "Expand navigation"
                  }
                >
                  <CollapseIcon size={15} />
                </button>
              </div>

              <nav
                ref={navRef}
                className="rail-nav"
                aria-label={lang === "ar" ? "التنقل الرئيسي للموظفين" : "Main employee navigation"}
              >
                <span
                  aria-hidden="true"
                  className="rail-active-pill"
                  style={{
                    transform: `translateY(${pill.y}px)`,
                    height: pill.h,
                    opacity: pill.ready ? 1 : 0,
                  }}
                />
                {items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    ref={(el) => {
                      itemRefs.current[to] = el;
                    }}
                    data-tooltip={label}
                    className={({ isActive }) => `rail-link${isActive ? " active" : ""}`}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span className="rail-link-label">{label}</span>
                  </NavLink>
                ))}
              </nav>

              <button
                className="rail-logout"
                type="button"
                onClick={() => void logout()}
                title={tText("تسجيل الخروج")}
              >
                <LogOut size={16} />
                {expanded && <span>{tText("تسجيل الخروج")}</span>}
              </button>
            </aside>

            <div className="employee-page-content">
              <Outlet />
            </div>
          </div>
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
          {dockItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              ref={(el) => {
                dockItemRefs.current[to] = el;
              }}
              className={({ isActive }) => `mobile-dock-item${isActive ? " active" : ""}`}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{label.split(" ")[0]}</span>
            </NavLink>
          ))}
          <button
            ref={(el) => {
              dockItemRefs.current["__more__"] = el;
            }}
            type="button"
            className={`mobile-dock-item${activeDockKey === "__more__" ? " active" : ""}`}
            onClick={() => setSheetOpen(true)}
          >
            <Menu size={19} aria-hidden="true" />
            <span>{lang === "ar" ? "المزيد" : "More"}</span>
          </button>
        </nav>

        {sheetOpen && (
          <div className="mobile-sheet-backdrop" onClick={() => setSheetOpen(false)}>
            <div className="mobile-sheet" onClick={(event) => event.stopPropagation()}>
              <div className="mobile-sheet-handle" />
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div>
                  <div className="eyebrow">{lang === "ar" ? "الحساب النشط" : "Active account"}</div>
                  <strong>{session.data?.full_name}</strong>
                </div>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setSheetOpen(false)}
                  aria-label={lang === "ar" ? "إغلاق" : "Close"}
                >
                  <X size={18} />
                </button>
              </div>
              <div style={{ display: "grid", gap: 4 }}>
                {items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    onClick={() => setSheetOpen(false)}
                    className={({ isActive }) => `mobile-sheet-link${isActive ? " active" : ""}`}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </div>
              <button
                type="button"
                className="btn secondary"
                style={{ justifyContent: "center", width: "100%", marginTop: 6 }}
                onClick={() => void logout()}
              >
                <LogOut size={16} />
                {tText("تسجيل الخروج")}
              </button>
            </div>
          </div>
        )}

        <footer className="footer">
          <div className="shell">SHAKWA — {lang === "ar" ? "بوابة الموظفين" : "Staff portal"}</div>
        </footer>
      </div>
    </StaffGate>
  );
}
