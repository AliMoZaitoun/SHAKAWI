import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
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
  const filterQuery = filtersToQuery(filters);
  const query = useQuery({
    queryKey: ["employee-complaints", filterQuery],
    queryFn: () => api<Complaint[]>(`/complaints/${filterQuery ? `?${filterQuery}` : ""}`),
    retry: false,
  });
  const allComplaints = useQuery({
    queryKey: ["employee-complaint-types"],
    queryFn: () => api<Complaint[]>("/complaints/"),
    retry: false,
  });
  const categories = Array.from(
    new Set((allComplaints.data ?? []).map((c) => c.category).filter(Boolean)),
  );
  const [search, setSearch] = useState("");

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

  const normalizedSearch = search.trim().toLowerCase();
  const rows = (query.data ?? []).filter((complaint) => {
    if (!normalizedSearch) return true;
    const nationalId =
      (complaint as Complaint & { citizen?: { national_id?: string | null } }).citizen
        ?.national_id ?? "";
    return `${complaint.title} ${complaint.tracking_code} ${complaint.category} ${nationalId}`
      .toLowerCase()
      .includes(normalizedSearch);
  });

  return (
    <>
      <div className="row" style={{ alignItems: "flex-end", gap: 12 }}>
        <label className="field-label" style={{ flex: 1, margin: 0 }}>
          {tText("بحث")}
          <input
            className="field"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={tText("العنوان أو الرمز أو التصنيف أو الرقم الوطني")}
          />
        </label>
        <button type="button" className="btn secondary" onClick={() => void query.refetch()}>
          <RefreshCw size={15} />
          {tText("تحديث")}
        </button>
      </div>
      <ComplaintFilters filters={filters} onChange={setFilters} categories={categories} />
      {actionError && (
        <div className="status error" role="alert">
          {actionError}
        </div>
      )}
      {!rows.length ? (
        <div className="empty">{tText("لا توجد شكاوى في النطاق أو لا تطابق البحث.")}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tText("الرمز")}</th>
                <th>{tText("العنوان")}</th>
                <th>{tText("التصنيف")}</th>
                <th>{tText("الحالة")}</th>
                <th>{tText("الأولوية")}</th>
                <th>{tText("تاريخ الإنشاء")}</th>
                <th>{tText("إجراء")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((complaint) => {
                const isArchived = Boolean(
                  (complaint as Complaint & { is_archived?: boolean }).is_archived,
                );
                const canArchive =
                  complaint.status === "RESOLVED" || complaint.status === "REJECTED";
                const priorityMeta = PRIORITY_META[complaint.priority] ?? {
                  label: complaint.priority,
                  color: "#475569",
                };

                return (
                  <tr key={complaint.id}>
                    <td className="code">{complaint.tracking_code}</td>
                    <td>
                      <Link to={`/employee/complaints/${complaint.id}`}>
                        <b>{complaint.title}</b>
                      </Link>
                    </td>
                    <td>{complaint.category}</td>
                    <td>
                      <span
                        className="badge"
                        style={{
                          background: STATUS_COLORS[complaint.status] ?? "#475569",
                          color: "#fff",
                        }}
                      >
                        {complaintStatusLabel(complaint.status, lang)}
                      </span>
                    </td>
                    <td>
                      <span
                        className="badge"
                        style={{
                          background: priorityMeta.color,
                          color: "#fff",
                        }}
                      >
                        {tText(priorityMeta.label)}
                      </span>
                    </td>
                    <td>{new Date(complaint.created_at).toLocaleDateString(lang)}</td>
                    <td>
                      <Link className="btn secondary" to={`/employee/complaints/${complaint.id}`}>
                        <UiText source="فتح التفاصيل" />
                      </Link>
                      {(isArchived || canArchive) && (
                        <button
                          type="button"
                          className="btn secondary"
                          onClick={() => void toggleArchive(complaint)}
                        >
                          {isArchived ? tText("استعادة") : tText("أرشفة")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
