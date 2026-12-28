import { Link, Navigate, Route, Routes, useParams } from "react-router-dom";
import { I18nProvider, useI18n } from "../shared/i18n/I18n";
import { Shell } from "../layouts/Shell";
import { EmployeeShell } from "../layouts/EmployeeShell";
import { AccessPage } from "../features/citizen/AccessPage";
import { HomePage } from "../features/citizen/HomePage";
import { NewComplaintPage } from "../features/citizen/NewComplaintPage";
import { MyComplaintsPage } from "../features/citizen/MyComplaintsPage";
import { PublicDetailPage } from "../features/citizen/PublicDetailPage";
import { PublicPage } from "../features/citizen/PublicPage";
import { TrackPage } from "../features/citizen/TrackPage";
import { EmployeeAccount } from "../features/employee/EmployeeAccount";
import { EmployeeLogin } from "../features/employee/EmployeeLogin";
import { EmployeeHome } from "../features/employee/EmployeeHome";
import { EmployeeComplaintDetail } from "../features/employee/EmployeeComplaintDetail";
import { Statistics } from "../features/employee/Statistics";
import { AuditAdmin } from "../features/admin/AuditAdmin";
import { DirectoratesAdmin } from "../features/admin/DirectoratesAdmin";
import { EmployeesAdmin } from "../features/admin/EmployeesAdmin";
import { RolesAdmin } from "../features/admin/RolesAdmin";
import { TranslationsAdmin } from "../features/admin/TranslationsAdmin";
import { ComplaintToolsPage } from "../features/employee/EvidenceDesk";
import { ComplaintTypesAdmin } from "../features/admin/ComplaintTypesAdmin";
import { FileSettingsAdmin } from "../features/admin/FileSettingsAdmin";
import { BrandingSettings } from "../features/admin/brand-settings/BrandingSettings";
import { AuthoritySettingsPage } from "../features/admin/AuthoritySettingsPage";
import { HelpPage } from "../features/employee/HelpPage";
import { BrandingRuntime } from "../shared/branding/Branding";
import { ConfirmProvider } from "../shared/ui/ConfirmDialog";

function NotFound() {
  const { tText } = useI18n();
  return (
    <section className="panel" style={{ textAlign: "center", padding: 56 }}>
      <div className="eyebrow">404 · NOT FOUND</div>
      <h1>{tText("هذه الصفحة غير موجودة")}</h1>
      <p className="muted">{tText("تحقق من الرابط أو عد إلى الصفحة الرئيسية.")}</p>
      <Link className="btn" to="/">
        {tText("العودة للرئيسية")}
      </Link>
    </section>
  );
}

function AuthorityRedirect() {
  const { authorityId } = useParams();
  return (
    <Navigate
      to={authorityId ? `/?authority_id=${encodeURIComponent(authorityId)}` : "/"}
      replace
    />
  );
}

export default function App() {
  return (
    <I18nProvider>
      <ConfirmProvider>
        <BrandingRuntime />
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<HomePage />} />
            <Route path="/authority/:authorityId" element={<AuthorityRedirect />} />
            <Route path="/complaints/new" element={<NewComplaintPage />} />
            <Route path="/complaints/mine" element={<MyComplaintsPage />} />
            <Route path="/track" element={<TrackPage />} />
            <Route path="/public" element={<PublicPage />} />
            <Route path="/public/:id" element={<PublicDetailPage />} />
            <Route path="/access" element={<AccessPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="/employee/login" element={<EmployeeLogin />} />
          <Route element={<EmployeeShell />}>
            <Route path="/employee/complaints" element={<EmployeeHome />} />
            <Route path="/employee/complaints/:id" element={<EmployeeComplaintDetail />} />
            <Route path="/employee/complaints/:id/tools" element={<ComplaintToolsPage />} />
            <Route path="/employee/statistics" element={<Statistics />} />
            <Route path="/employee/account" element={<EmployeeAccount />} />
            <Route path="/employee/admin/directorates" element={<DirectoratesAdmin />} />
            <Route path="/employee/admin/complaint-types" element={<ComplaintTypesAdmin />} />
            <Route path="/employee/admin/settings/files" element={<FileSettingsAdmin />} />
            <Route path="/employee/admin/settings/branding" element={<BrandingSettings />} />
            <Route path="/employee/admin/employees" element={<EmployeesAdmin />} />
            <Route path="/employee/admin/roles" element={<RolesAdmin />} />
            {/* <Route path="/employee/admin/languages" element={<TranslationsAdmin />} /> */}
            <Route
              path="/employee/admin/translations"
              element={<Navigate to="/employee/admin/languages" replace />}
            />
            <Route path="/employee/admin/authority-settings" element={<AuthoritySettingsPage />} />
            <Route path="/employee/help" element={<HelpPage />} />
            <Route path="/employee/admin/audit" element={<AuditAdmin />} />
          </Route>
        </Routes>
      </ConfirmProvider>
    </I18nProvider>
  );
}
