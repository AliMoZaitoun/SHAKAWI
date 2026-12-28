import { NavLink, Link, Outlet } from "react-router-dom";
import {
  BarChart3,
  Building2,
  ClipboardList,
  History,
  Languages,
  LogOut,
  MessageSquareText,
  Shield,
  Settings2,
  Tags,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useI18n } from "../shared/i18n/I18n";
import { LanguageSelector } from "../shared/i18n/LanguageSelector";
import { api } from "../shared/api/client";
import { useSession } from "../shared/api/hooks";
import { hasGlobalPermission, hasPermission } from "../features/employee/permissions";
import { StaffGate } from "../features/employee/StaffGate";
import { BrandMark } from "../shared/branding/Branding";

function EmployeeNavLink({
  to,
  label,
  icon: Icon,
}: {
  to: string;
  label: string;
  icon: LucideIcon;
}) {
  return (
    <NavLink to={to} className={({ isActive }) => `employee-nav-link${isActive ? " active" : ""}`}>
      <Icon size={17} aria-hidden="true" />
      <span>{label}</span>
    </NavLink>
  );
}

export function EmployeeShell() {
  const { lang, tText } = useI18n();
  const session = useSession();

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
          <div className="employee-workspace">
            <aside className="employee-sidebar panel">
              <div className="employee-sidebar-user">
                <span className="eyebrow">{lang === "ar" ? "الحساب النشط" : "Active account"}</span>
                <strong>{session.data?.full_name}</strong>
              </div>
              <nav
                className="employee-nav"
                aria-label={lang === "ar" ? "التنقل الرئيسي للموظفين" : "Main employee navigation"}
              >
                {hasPermission(session.data, "complaints.view") && (
                  <EmployeeNavLink
                    to="/employee/complaints"
                    label={tText("سجل الشكاوى")}
                    icon={ClipboardList}
                  />
                )}
                {hasPermission(session.data, "reports.view") && (
                  <EmployeeNavLink
                    to="/employee/statistics"
                    label={tText("الإحصائيات")}
                    icon={BarChart3}
                  />
                )}
                <EmployeeNavLink to="/employee/account" label={tText("الحساب")} icon={UserRound} />
                {hasPermission(session.data, "directorates.manage") && (
                  <EmployeeNavLink
                    to="/employee/admin/directorates"
                    label={tText("المديريات")}
                    icon={Building2}
                  />
                )}
                {hasPermission(session.data, "complaint_types.manage") && (
                  <EmployeeNavLink
                    to="/employee/admin/complaint-types"
                    label={tText("أنواع الشكاوى")}
                    icon={Tags}
                  />
                )}
                {hasPermission(session.data, "authority.settings.manage") && (
                  <EmployeeNavLink
                    to="/employee/admin/authority-settings"
                    label={tText("الإعدادات")}
                    icon={Settings2}
                  />
                )}
                <EmployeeNavLink
                  to="/employee/help"
                  label={tText("دليل الاستخدام")}
                  icon={MessageSquareText}
                />
                {hasPermission(session.data, "employees.manage") && (
                  <EmployeeNavLink
                    to="/employee/admin/employees"
                    label={tText("الموظفون")}
                    icon={UsersRound}
                  />
                )}
                {hasGlobalPermission(session.data, "rbac.manage") && (
                  <>
                    <EmployeeNavLink
                      to="/employee/admin/roles"
                      label={tText("الأدوار والصلاحيات")}
                      icon={Shield}
                    />
                    {/* <EmployeeNavLink
                      to="/employee/admin/languages"
                      label={tText("اللغات")}
                      icon={Languages}
                    /> */}
                  </>
                )}
                {hasGlobalPermission(session.data, "audit.view") && (
                  <EmployeeNavLink
                    to="/employee/admin/audit"
                    label={tText("سجل التدقيق")}
                    icon={History}
                  />
                )}
              </nav>
              <button
                className="btn ghost employee-logout"
                type="button"
                onClick={async () => {
                  await api("/auth/logout", { method: "POST" });
                  window.location.assign("/");
                }}
              >
                <LogOut size={16} />
                {tText("تسجيل الخروج")}
              </button>
            </aside>
            <div className="employee-page-content">
              <Outlet />
            </div>
          </div>
        </main>
        <footer className="footer">
          <div className="shell">SHAKWA — {lang === "ar" ? "بوابة الموظفين" : "Staff portal"}</div>
        </footer>
      </div>
    </StaffGate>
  );
}
