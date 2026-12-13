import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Eye, Send } from "lucide-react";
import { api } from "../../shared/api/client";
import { useResource } from "../../shared/api/hooks";
import { setBrandAuthority, useBranding } from "../../shared/branding/Branding";
import type { PublicAuthority } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { PublicPageData, statusText } from "./shared";

export function AuthorityLandingPage() {
  const { authorityId = "" } = useParams();
  // The authority page is addressed by its opaque GUID, not the internal int id.
  const id = authorityId;
  const { lang, tText } = useI18n();
  const branding = useBranding();
  const authority = useResource<PublicAuthority>(
    id ? `/complaints/public/authorities/${encodeURIComponent(id)}` : "/complaints/public/authorities/0",
    lang,
    !!id,
  );
  const complaints = useQuery({
    queryKey: ["authority-public-complaints", id, lang],
    queryFn: () => api<PublicPageData>(`/complaints/public?page=1&page_size=6&authority_id=${encodeURIComponent(id)}`, { language: lang }),
    enabled: !!id,
    retry: false,
  });

  useEffect(() => {
    if (!id) return;
    setBrandAuthority(id);
    return () => setBrandAuthority("");
  }, [id]);

  if (!id) return <div className="status error" role="alert">{tText("هذه الصفحة غير موجودة")}</div>;
  if (authority.isLoading) return <div className="skeleton" />;
  if (authority.error || !authority.data) {
    return <div className="status error" role="alert">{tText("تعذر تحميل بيانات الجهة.")}</div>;
  }
  const item = authority.data;
  const qr = `/api/v1/complaints/public/submit-qr.png?authority_id=${encodeURIComponent(item.public_id)}`;

  return (
    <div className="citizen-home">
      <section className="panel" style={{ padding: "clamp(24px, 5vw, 48px)", marginBottom: 18 }}>
        <span className="eyebrow">{item.is_main_authority ? tText("الهيئة الرئيسية") : tText("الجهة الحكومية")}</span>
        <div className="row" style={{ justifyContent: "space-between", gap: 18, alignItems: "center" }}>
          <div>
            <h1 style={{ color: "var(--brand-dark)", fontSize: 32 }}>{item.name}</h1>
            {item.description && <p className="muted">{item.description}</p>}
            <p className="muted">{tText("قدّم شكواك إلى هذه الجهة أو إلى إحدى الجهات التابعة لها.")}</p>
            {item.accepting_complaints ? (
              <Link className="btn" to={`/complaints/new?authority_id=${id}`}><Send size={16} /> <UiText source="تقديم شكوى" /></Link>
            ) : (
              <div className="status info" role="status">{tText("هذه الجهة لا تستقبل الشكاوى حاليًا.")}</div>
            )}
          </div>
          {branding?.logo_url && <img src={branding.logo_url} alt="" style={{ width: 112, height: 112, objectFit: "contain" }} />}
        </div>
      </section>

      <section className="citizen-qr-card" aria-label={tText("رمز QR للصفحة العامة للجهة")}>
        <div className="citizen-qr-copy">
          <strong>{tText("رابط الصفحة العامة")} — {item.name}</strong>
          <span dir="ltr">{`${window.location.origin}/authority/${id}`}</span>
          <a className="btn secondary" href={`${qr}&download=true`} download>
            <Download size={16} aria-hidden="true" /> {tText("تنزيل رمز QR")}
          </a>
        </div>
        <img className="citizen-qr-image" src={qr} alt={tText("رمز QR لصفحة الجهة")} width={176} height={176} />
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div><h2>{tText("الجهات التابعة")}</h2><p className="muted">{tText("يمكن فتح صفحة مستقلة لكل جهة أدنى في التسلسل.")}</p></div>
          <Link className="btn secondary" to={`/public?authority_id=${id}`}><Eye size={16} /> <UiText source="الشكاوى المنشورة" /></Link>
        </div>
        {item.descendants.length ? (
          <div className="grid grid-two" style={{ marginTop: 12 }}>
            {item.descendants.map((child) => (
              <Link className="panel" key={child.id} to={`/authority/${encodeURIComponent(child.public_id)}`}>
                <strong>{child.hierarchy_path ?? child.name}</strong>
                {child.description && <p className="muted">{child.description}</p>}
              </Link>
            ))}
          </div>
        ) : <p className="muted">{tText("لا توجد جهات تابعة نشطة.")}</p>}
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2>{tText("أحدث الشكاوى المنشورة")}</h2>
          <Link to={`/public?authority_id=${id}`}><UiText source="عرض الكل" /></Link>
        </div>
        {complaints.isLoading ? <div className="skeleton" /> : complaints.error ? (
          <p className="status error">{tText("تعذر تحميل الشكاوى المنشورة.")}</p>
        ) : complaints.data?.items.length ? (
          <div className="grid grid-two">
            {complaints.data.items.map((complaint) => (
              <Link className="panel" key={complaint.id} to={`/public/${complaint.id}?authority_id=${id}`}>
                <span className="badge">{statusText(complaint.status, lang)}</span>
                <h3>{complaint.title}</h3>
                <p className="muted">{complaint.details}</p>
              </Link>
            ))}
          </div>
        ) : <p className="muted">{tText("لا توجد شكاوى منشورة ضمن هذه الجهة.")}</p>}
      </section>
    </div>
  );
}