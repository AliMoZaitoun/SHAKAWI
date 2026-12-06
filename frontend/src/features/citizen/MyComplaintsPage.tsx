import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api } from "../../shared/api/client";
import { useResource } from "../../shared/api/hooks";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";

type PortalResponse = {
  statistics: {
    total: number;
    pending: number;
    in_progress: number;
    resolved: number;
    rejected: number;
  };
  items: {
    id: number;
    tracking_code: string;
    title: string;
    category: string;
    directorate_name: string;
    status: "PENDING" | "IN_PROGRESS" | "RESOLVED" | "REJECTED";
    created_at: string;
    is_public: boolean;
    is_archived: boolean;
  }[];
};

const statusLabel: Record<PortalResponse["items"][number]["status"], string> = {
  PENDING: "جديدة",
  IN_PROGRESS: "قيد المعالجة",
  RESOLVED: "تمت المعالجة",
  REJECTED: "مرفوضة",
};

export function MyComplaintsPage() {
  const { lang, tText } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  const [portalReady, setPortalReady] = useState(!token);
  const [linkError, setLinkError] = useState("");

  useEffect(() => {
    if (!token) {
      setPortalReady(true);
      return;
    }
    let active = true;
    setPortalReady(false);
    setLinkError("");
    api<{ ok: boolean }>("/citizens/portal/open", { method: "POST", body: { token } })
      .then(() => {
        if (!active) return;
        setPortalReady(true);
        navigate("/complaints/mine", { replace: true });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLinkError(error instanceof Error ? error.message : "رابط الشكاوى غير صالح.");
        navigate("/complaints/mine", { replace: true });
      });
    return () => {
      active = false;
    };
  }, [token, navigate]);

  const query = useResource<PortalResponse>(
    `/citizens/portal/complaints?lang=${encodeURIComponent(lang)}`,
    lang,
    portalReady && !token && !linkError,
  );

  if (token || (!portalReady && !linkError)) {
    return <section className="panel"><p className="muted"><UiText source="جارٍ التحقق من رابطك…" /></p></section>;
  }
  if (linkError) {
    return (
      <section className="panel" role="alert">
        <h1><UiText source="تعذر فتح رابط الشكاوى" /></h1>
        <p className="muted">{linkError}</p>
        <Link className="btn" to="/complaints/new"><UiText source="تقديم شكوى" /></Link>
      </section>
    );
  }
  if (query.isLoading) return <section className="panel"><div className="skeleton" /></section>;
  if (query.error || !query.data) {
    return (
      <section className="panel" role="alert">
        <h1><UiText source="تعذر تحميل شكاويك" /></h1>
        <p className="muted">{tText("افتح رابط شكاواك المحفوظ على هذا الجهاز للوصول إلى القائمة.")}</p>
        <button className="btn secondary" type="button" onClick={() => void query.refetch()}>
          <UiText source="إعادة المحاولة" />
        </button>
      </section>
    );
  }

  const { statistics, items } = query.data;
  const statCards = [
    ["إجمالي الشكاوى", statistics.total],
    ["جديدة", statistics.pending],
    ["قيد المعالجة", statistics.in_progress],
    ["تمت المعالجة", statistics.resolved],
    ["مرفوضة", statistics.rejected],
  ] as const;

  return (
    <div className="panel" style={{ maxWidth: 980, margin: "auto" }}>
      <span className="eyebrow">CITIZEN PORTAL / شكاواي</span>
      <h1><UiText source="جميع شكاويك" /></h1>
      <p className="muted"><UiText source="تُعرض الشكاوى من الأحدث إلى الأقدم." /></p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, margin: "18px 0 24px" }}>
        {statCards.map(([label, value]) => (
          <div className="status info" key={label} style={{ margin: 0, textAlign: "center" }}>
            <small className="muted"><UiText source={label} /></small>
            <strong style={{ display: "block", fontSize: 24 }}>{value}</strong>
          </div>
        ))}
      </div>
      {items.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {["الشكوى", "الجهة", "الحالة", "تاريخ التقديم", "رمز المتابعة"].map((heading) => (
                  <th key={heading}><UiText source={heading} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <b>{item.title}</b>
                    <div className="muted">{item.category}</div>
                    {item.is_archived && <small className="muted"><UiText source="مؤرشفة" /></small>}
                  </td>
                  <td>{item.directorate_name || "—"}</td>
                  <td><span className={`badge ${item.status === "REJECTED" ? "red" : ""}`}>{tText(statusLabel[item.status])}</span></td>
                  <td>{new Date(item.created_at).toLocaleString(lang)}</td>
                  <td><Link to={`/track?code=${encodeURIComponent(item.tracking_code)}`}>{item.tracking_code}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="admin-empty"><p><UiText source="لا توجد شكاوى مسجلة لهذا الرابط." /></p></div>
      )}
    </div>
  );
}
