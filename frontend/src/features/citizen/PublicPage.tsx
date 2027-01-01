import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { useDirectorates, useResource } from "../../shared/api/hooks";
import { setBrandAuthority } from "../../shared/branding/Branding";
import type { PublicAuthority } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { FormField as Field } from "../../shared/ui/FormField";
import { UiText } from "../../shared/i18n/UiText";
import { formatDuration } from "../../shared/formatDuration";
import { CitizenLoadError, PublicPageData, statusText, statusBadgeStyle } from "./shared";
import { groupByLedgerDate } from "../../shared/ui/ledger";

export function PublicPage() {
  const { lang, tText } = useI18n();
  const [searchParams] = useSearchParams();
  const authorityId = searchParams.get("authority_id") ?? "";
  const authority = useResource<PublicAuthority>(
    authorityId
      ? `/complaints/public/authorities/${encodeURIComponent(authorityId)}`
      : "/complaints/public/authorities/0",
    lang,
    !!authorityId,
  );
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [directorate, setDirectorate] = useState("");
  const directorates = useDirectorates(lang, authorityId || undefined);
  const params = new URLSearchParams({ page: String(page), page_size: "12" });
  if (authorityId) params.set("authority_id", authorityId);
  if (status) params.set("status", status);
  if (directorate) params.set("directorate_id", directorate);
  useEffect(() => {
    setPage(1);
    setDirectorate("");
    if (authorityId) setBrandAuthority(authorityId);
    return () => {
      if (authorityId) setBrandAuthority("");
    };
  }, [authorityId]);
  const query = useQuery({
    queryKey: ["public", params.toString(), lang],
    queryFn: () => api<PublicPageData>(`/complaints/public?${params}`, { language: lang }),
    retry: false,
  });

  return (
    <>
      <header style={{ marginBottom: 20 }}>
        <span className="eyebrow">OPEN RECORDS · PUBLIC VIEW</span>
        <h1 style={{ color: "var(--brand-dark)" }}>
          <UiText source="الشكاوى المنشورة" />
          {authority.data ? ` — ${authority.data.name}` : ""}
        </h1>
        <p className="muted">
          {tText(
            "يظهر فقط المحتوى العام المعتمد. لا تُعرض بيانات المواطنين أو رموز التتبع أو الملفات.",
          )}
        </p>
      </header>
      <div className="panel">
        <div className="form-grid public-filters">
          <Field label="الحالة">
            <select
              className="field"
              value={status}
              onChange={(event) => {
                setPage(1);
                setStatus(event.target.value);
              }}
            >
              <option value="">
                <UiText source="جميع الحالات" />
              </option>
              {["IN_PROGRESS", "RESOLVED", "REJECTED"].map((item) => (
                <option key={item} value={item}>
                  {statusText(item, lang)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="الجهة">
            <select
              className="field"
              value={directorate}
              onChange={(event) => {
                setPage(1);
                setDirectorate(event.target.value);
              }}
            >
              <option value="">
                <UiText source={authorityId ? "كل الجهات التابعة لهذه الجهة" : "كل الجهات"} />
              </option>
              {directorates.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.hierarchy_path ?? item.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {query.isLoading ? (
          <div className="grid" style={{ marginTop: 18 }}>
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        ) : query.error ? (
          <CitizenLoadError
            message={tText("تعذر تحميل الشكاوى المنشورة.")}
            onRetry={() => void query.refetch()}
          />
        ) : query.data?.items.length ? (
          <>
            <div className="ledger content-reveal" style={{ marginTop: 18 }}>
              <div className="ledger-columns-head ledger-public" aria-hidden="true">
                <span />
                <span>{tText("الشكوى")}</span>
                <span>{tText("التصنيف")}</span>
                <span>{tText("الحالة")}</span>
                <span>{tText("التاريخ")}</span>
                <span style={{ textAlign: "end" }}>{tText("إجراء")}</span>
              </div>
              {groupByLedgerDate(query.data!.items).map((group) => (
                <section key={group.key} className="ledger-group">
                  <header className="ledger-group-header">
                    <span>{lang === "en" ? group.en : group.ar}</span>
                    <span className="ledger-group-count">{group.items.length}</span>
                  </header>
                  {group.items.map((item) => {
                    const badgeStyle = statusBadgeStyle(item.status);
                    const stripeColor =
                      (badgeStyle as { color?: string; background?: string }).color ??
                      "var(--brand-primary)";
                    const detailHref = `/public/${item.id}${authorityId ? `?authority_id=${encodeURIComponent(authorityId)}` : ""}`;
                    return (
                      <div key={item.id} className="ledger-row ledger-public">
                        <span
                          className="ledger-stripe"
                          style={{ background: stripeColor }}
                          aria-hidden="true"
                        />
                        <div className="ledger-main">
                          <Link className="ledger-title" to={detailHref}>
                            {item.title}
                          </Link>
                          {item.details && <span className="ledger-excerpt">{item.details}</span>}
                          <div className="row" style={{ gap: 8 }}>
                            <span className="ledger-code">#{item.id}</span>
                            {item.complaint_type?.sla_duration_minutes && (
                              <span className="muted" style={{ fontSize: 11.5 }}>
                                {tText("المدة التقديرية")}:{" "}
                                {formatDuration(item.complaint_type.sla_duration_minutes, lang)}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="ledger-cell ledger-cell-category">{item.category}</span>
                        <span className="ledger-cell ledger-cell-status">
                          <span className="badge" style={badgeStyle}>
                            {statusText(item.status, lang)}
                          </span>
                        </span>
                        <span className="ledger-cell muted ledger-cell-date">
                          {new Date(item.created_at).toLocaleDateString(lang)}
                        </span>
                        <div className="ledger-actions">
                          <Link className="btn secondary" to={detailHref}>
                            <UiText source="التفاصيل" />
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </section>
              ))}
            </div>
            <div className="row" style={{ justifyContent: "space-between", marginTop: 20 }}>
              <button
                className="btn secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                <UiText source="السابق" />
              </button>
              <span className="muted">
                {tText("صفحة")} {query.data.page} {tText("من")} {query.data.pages}
              </span>
              <button
                className="btn secondary"
                disabled={page >= query.data.pages}
                onClick={() => setPage(page + 1)}
              >
                <UiText source="التالي" />
              </button>
            </div>
          </>
        ) : (
          <div className="empty">
            <UiText source="لا توجد شكاوى منشورة ضمن هذه المعايير." />
          </div>
        )}
      </div>
    </>
  );
}
