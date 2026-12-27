import { useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api } from "../../shared/api/client";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { formatDuration } from "../../shared/formatDuration";
import {
  CitizenLoadError,
  PanelLoading,
  PublicComplaint,
  statusText,
  statusBadgeStyle,
} from "./shared";

function formatElapsed(createdAt?: string | null, resolvedAt?: string | null, lang = "ar") {
  if (!createdAt || !resolvedAt) return "";
  const start = new Date(createdAt).getTime();
  const end = new Date(resolvedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return "";

  const diffMs = Math.max(0, end - start);
  const days = Math.floor(diffMs / 86_400_000);
  const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);

  if (days === 0) {
    if (hours <= 1) return lang === "en" ? "Less than 1 hour" : "أقل من ساعة";
    return lang === "en" ? `${hours} hours` : `${hours} ساعات`;
  }
  if (days === 1) return lang === "en" ? "1 day" : "يوم واحد";
  if (days === 2) return lang === "en" ? "2 days" : "يومان";
  if (days <= 10) return lang === "en" ? `${days} days` : `${days} أيام`;
  return lang === "en" ? `${days} days` : `${days} يومًا`;
}

export function PublicDetailPage() {
  const { id } = useParams();
  const { lang, tText } = useI18n();
  const [searchParams] = useSearchParams();
  const authorityId = searchParams.get("authority_id") ?? "";
  const authorityQuery = authorityId ? `?authority_id=${encodeURIComponent(authorityId)}` : "";
  const query = useQuery({
    queryKey: ["public-detail", id, authorityId, lang],
    queryFn: () =>
      api<PublicComplaint>(`/complaints/public/${id}${authorityQuery}`, { language: lang }),
    enabled: !!id,
    retry: false,
  });

  const complaint = query.data;

  const resolvedInfo = useMemo(() => {
    if (!complaint) return null;
    if (complaint.status !== "RESOLVED" && !complaint.resolution_report) return null;

    const c = complaint as PublicComplaint & {
      resolved_at?: string | null;
      updated_at?: string | null;
    };
    const resolvedAtStr =
      complaint.status === "RESOLVED" ? (c.resolved_at ?? c.updated_at ?? null) : null;
    const dateText =
      resolvedAtStr && !Number.isNaN(new Date(resolvedAtStr).getTime())
        ? new Date(resolvedAtStr).toLocaleDateString(lang)
        : "";
    const durationText = formatElapsed(complaint.created_at, resolvedAtStr, lang);

    return { dateText, durationText };
  }, [complaint, lang]);

  if (query.isLoading) return <PanelLoading />;
  if (query.error) {
    return (
      <CitizenLoadError
        message={tText("تعذر العثور على الشكوى العامة.")}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (!complaint) return null;

  return (
    <>
      <Link className="btn secondary" to={`/public${authorityQuery}`}>
        <ArrowRight size={16} />
        <UiText source="العودة للقائمة" />
      </Link>
      <article className="panel" style={{ marginTop: 16 }}>
        <div className="eyebrow">PUBLIC COMPLAINT · #{complaint.id}</div>
        <div
          className="row"
          style={{ justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 12 }}
        >
          <h1>{complaint.title}</h1>
          <span className="badge" style={statusBadgeStyle(complaint.status)}>
            {statusText(complaint.status, lang)}
          </span>
        </div>
        <p className="muted" style={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}>
          {complaint.public_text_hidden ? tText("النص مخفي مؤقتًا للمراجعة.") : complaint.details}
        </p>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          <span className="badge">{complaint.category}</span>
          <span className="muted">{new Date(complaint.created_at).toLocaleDateString(lang)}</span>
        </div>

        {complaint.complaint_type?.sla_duration_minutes && (
          <div className="status info" style={{ marginTop: 12 }}>
            <b>{tText("المدة التقديرية")}: </b>
            {formatDuration(complaint.complaint_type.sla_duration_minutes, lang)}
          </div>
        )}

        {resolvedInfo && (
          <div
            className="status success"
            role="status"
            style={{
              marginTop: 16,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div
              className="row"
              style={{
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <b>{lang === "en" ? "Resolution Summary" : "ملخص المعالجة"}</b>
              {resolvedInfo.durationText && (
                <span className="badge">
                  {lang === "en" ? "Duration:" : "المدة المستغرقة:"} {resolvedInfo.durationText}
                </span>
              )}
            </div>
            {resolvedInfo.dateText && (
              <small>
                {lang === "en" ? "Resolved on:" : "تاريخ الحل:"} {resolvedInfo.dateText}
              </small>
            )}
            {complaint.resolution_report && (
              <div style={{ marginTop: 4 }}>
                <b style={{ display: "block", marginBottom: 4 }}>{tText("تقرير المعالجة")}</b>
                <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>
                  {complaint.resolution_report}
                </p>
              </div>
            )}
          </div>
        )}

        {(complaint.notes?.length ?? 0) > 0 && (
          <div style={{ marginTop: 20 }}>
            <h3>{lang === "en" ? "Public Updates" : "الملاحظات العامة"}</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {complaint.notes.map((note, index) => (
                <div
                  key={index}
                  className="status info"
                  style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.6 }}
                >
                  {note.note}
                </div>
              ))}
            </div>
          </div>
        )}
      </article>
    </>
  );
}
