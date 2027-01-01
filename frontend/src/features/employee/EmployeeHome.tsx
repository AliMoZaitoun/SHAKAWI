import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import type { Complaint } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { StaffGate } from "./StaffGate";
import {
  ComplaintFilters,
  EMPTY_FILTERS,
  STATUS_COLORS,
  filtersToQuery,
  type ComplaintFilterValues,
} from "./ComplaintFilters";
import { complaintStatusLabel } from "./permissions";
import { RefreshCw, Search } from "lucide-react";
import { groupByLedgerDate } from "../../shared/ui/ledger";

const PRIORITY_META: Record<string, { label: string; color: string }> = {
  URGENT: { label: "عاجلة", color: "#b91c1c" },
  HIGH: { label: "عالية", color: "#c2410c" },
  MEDIUM: { label: "متوسطة", color: "#1d4ed8" },
  LOW: { label: "منخفضة", color: "#15803d" },
};

export function EmployeeHome() {
  const { tText } = useI18n();

  return (
    <StaffGate>
      <section className="panel">
        <div className="eyebrow">DIRECTORATE DESK</div>
        <h1>{tText("سجل الشكاوى")}</h1>
        <ComplaintList />
      </section>
    </StaffGate>
  );
}

function ComplaintList() {
  const { lang, tText } = useI18n();
  const cache = useQueryClient();
  const [filters, setFilters] = useState<ComplaintFilterValues>(EMPTY_FILTERS);
  const [actionError, setActionError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams(filtersToQuery(filters));
  if (search.trim()) params.set("q", search.trim());
  params.set("page", String(page));
  params.set("page_size", "20");
  const queryString = params.toString();
  const query = useQuery({
    queryKey: ["employee-complaints", queryString],
    queryFn: () => api<{ items: Complaint[]; total: number }>(`/complaints/?${queryString}`),
    placeholderData: (previous) => previous,
    retry: false,
  });
  const total = query.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 20));

  useEffect(() => {
    if (query.data && page > pages) setPage(pages);
  }, [query.data, page, pages]);

  async function toggleArchive(complaint: Complaint & { is_archived?: boolean }) {
    setActionError("");
    try {
      await api(`/complaints/${complaint.id}/${complaint.is_archived ? "unarchive" : "archive"}`, {
        method: "POST",
      });
      await cache.invalidateQueries({ queryKey: ["employee-complaints"] });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : tText("تعذر تغيير حالة الأرشفة"));
    }
  }

  if (query.isLoading) return <div className="skeleton" />;
  if (query.error) {
    return (
      <div className="status error" role="alert">
        {query.error instanceof Error ? query.error.message : tText("تعذر تحميل البيانات.")}
        <button type="button" className="btn secondary" onClick={() => void query.refetch()}>
          <RefreshCw size={15} />
          {tText("إعادة المحاولة")}
        </button>
      </div>
    );
  }

  const rows = query.data?.items ?? [];

  return (
    <>
      <div className="row" style={{ alignItems: "flex-end", gap: 12 }}>
        <label className="field-label" style={{ flex: 1, margin: 0, display: "grid", gap: 6 }}>
          <span>{tText("بحث")}</span>
          <div style={{ position: "relative" }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{
                position: "absolute",
                insetInlineStart: 12,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--muted)",
                pointerEvents: "none",
              }}
            />
            <input
              type="search"
              className="field"
              style={{ paddingInlineStart: 36 }}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder={tText("العنوان أو الرمز أو التصنيف أو الرقم الوطني")}
            />
          </div>
        </label>
        <button type="button" className="btn secondary" onClick={() => void query.refetch()}>
          <RefreshCw size={15} />
          {tText("تحديث")}
        </button>
      </div>
      <ComplaintFilters
        filters={filters}
        onChange={(next) => {
          setFilters(next);
          setPage(1);
        }}
      />
      {actionError && (
        <div className="status error" role="alert">
          {actionError}
        </div>
      )}
      {!rows.length ? (
        <div className="empty">{tText("لا توجد شكاوى في النطاق أو لا تطابق البحث.")}</div>
      ) : (
        <div className="ledger content-reveal">
          <div className="ledger-columns-head" aria-hidden="true">
            <span />
            <span>{tText("الشكوى والرمز")}</span>
            <span>{tText("التصنيف")}</span>
            <span>{tText("الأولوية")}</span>
            <span>{tText("الحالة")}</span>
            <span>{tText("التاريخ")}</span>
            <span style={{ textAlign: "end" }}>{tText("إجراء")}</span>
          </div>
          {groupByLedgerDate(rows).map((group) => (
            <section key={group.key} className="ledger-group">
              <header className="ledger-group-header">
                <span>{lang === "en" ? group.en : group.ar}</span>
                <span className="ledger-group-count">{group.items.length}</span>
              </header>
              {group.items.map((complaint) => {
                const isArchived = Boolean(
                  (complaint as Complaint & { is_archived?: boolean }).is_archived,
                );
                const canArchive =
                  complaint.status === "RESOLVED" || complaint.status === "REJECTED";
                const statusColor = STATUS_COLORS[complaint.status] ?? "#475569";
                const priorityMeta = PRIORITY_META[complaint.priority] ?? {
                  label: complaint.priority,
                  color: "#475569",
                };

                return (
                  <div key={complaint.id} className="ledger-row">
                    <span
                      className="ledger-stripe"
                      style={{ background: statusColor }}
                      aria-hidden="true"
                    />
                    <div className="ledger-main">
                      <Link className="ledger-title" to={`/employee/complaints/${complaint.id}`}>
                        {complaint.title}
                      </Link>
                      <span className="ledger-code">{complaint.tracking_code}</span>
                    </div>
                    <span className="ledger-cell ledger-cell-category">{complaint.category}</span>
                    <span className="ledger-cell ledger-cell-priority">
                      <span
                        className="ledger-priority-dot"
                        style={{ background: priorityMeta.color }}
                        aria-hidden="true"
                      />
                      {tText(priorityMeta.label)}
                    </span>
                    <span className="ledger-cell ledger-cell-status">
                      <span className="badge" style={{ background: statusColor, color: "#fff" }}>
                        {complaintStatusLabel(complaint.status, lang)}
                      </span>
                    </span>
                    <span className="ledger-cell muted ledger-cell-date">
                      {new Date(complaint.created_at).toLocaleDateString(lang)}
                    </span>
                    <div className="ledger-actions">
                      <Link className="btn secondary" to={`/employee/complaints/${complaint.id}`}>
                        <UiText source="فتح التفاصيل" />
                      </Link>
                      {(isArchived || canArchive) && (
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => void toggleArchive(complaint)}
                        >
                          {isArchived ? tText("استعادة") : tText("أرشفة")}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}
      <div className="row" style={{ justifyContent: "center", gap: 12, marginTop: 12 }}>
        <button
          type="button"
          className="btn secondary"
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
        >
          {tText("السابق")}
        </button>
        <span className="muted">
          {page} / {pages}
        </span>
        <button
          type="button"
          className="btn secondary"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
        >
          {tText("التالي")}
        </button>
      </div>
    </>
  );
}
