import { ChevronDown, ChevronUp, Download } from "lucide-react";
import { useState } from "react";
import { downloadFile } from "../../shared/api/download";
import { useDirectorates } from "../../shared/api/hooks";
import { useI18n } from "../../shared/i18n/I18n";
import { complaintStatusLabel } from "./permissions";

export type ComplaintFilterValues = {
  status: string;
  category: string;
  date_from: string;
  date_to: string;
  priority: string;
  is_public: string;
  directorate_id: string;
  archived: string;
};

export const EMPTY_FILTERS: ComplaintFilterValues = {
  status: "",
  category: "",
  date_from: "",
  date_to: "",
  priority: "",
  is_public: "",
  directorate_id: "",
  archived: "false",
};

export const STATUS_COLORS: Record<string, string> = {
  PENDING: "#b45309",
  IN_PROGRESS: "#1d4ed8",
  RESOLVED: "#15803d",
  REJECTED: "#b91c1c",
};

const PRIORITIES: [string, string][] = [
  ["LOW", "منخفضة"],
  ["MEDIUM", "متوسطة"],
  ["HIGH", "عالية"],
  ["URGENT", "عاجلة"],
];

export function filtersToQuery(filters: ComplaintFilterValues): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  return params.toString();
}

export function ComplaintFilters({
  filters,
  onChange,
  categories,
}: {
  filters: ComplaintFilterValues;
  onChange: (next: ComplaintFilterValues) => void;
  categories: string[];
}) {
  const { lang } = useI18n();
  const directorates = useDirectorates(lang);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(() => localStorage.getItem("complaint-filters-open") !== "0");
  const toggle = () => {
    const next = !open;
    setOpen(next);
    localStorage.setItem("complaint-filters-open", next ? "1" : "0");
  };
  const activeCount = Object.entries(filters).filter(([key, value]) => value && !(key === "archived" && value === "false")).length;
  const set = (key: keyof ComplaintFilterValues, value: string) =>
    onChange({ ...filters, [key]: value });
  const query = filtersToQuery(filters);

  async function exportAs(kind: "xlsx" | "pdf") {
    setMessage("");
    try {
      await downloadFile(
        `/complaints/export.${kind}${query ? `?${query}` : ""}`,
        `complaints.${kind}`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر تنزيل الملف");
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn secondary" aria-expanded={open} onClick={toggle}>
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />} {open ? "إخفاء الفلاتر" : "إظهار الفلاتر"}
          {!open && activeCount > 0 ? ` (${activeCount})` : ""}
        </button>
        <button type="button" className="btn secondary" onClick={() => void exportAs("xlsx")}>
          <Download size={15} /> تصدير Excel
        </button>
        <button type="button" className="btn secondary" onClick={() => void exportAs("pdf")}>
          <Download size={15} /> تصدير PDF
        </button>
      </div>
      <div className="form-grid complaint-filters-grid" hidden={!open} style={{ marginTop: 8 }}>
        <label className="field-label">
          الحالة
          <select className="field" value={filters.status} onChange={(e) => set("status", e.target.value)}>
            <option value="">الكل</option>
            {["PENDING", "IN_PROGRESS", "RESOLVED", "REJECTED"].map((item) => (
              <option key={item} value={item}>
                {complaintStatusLabel(item, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          النوع
          <select className="field" value={filters.category} onChange={(e) => set("category", e.target.value)}>
            <option value="">الكل</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          الأولوية
          <select className="field" value={filters.priority} onChange={(e) => set("priority", e.target.value)}>
            <option value="">الكل</option>
            {PRIORITIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          عامة / خاصة
          <select className="field" value={filters.is_public} onChange={(e) => set("is_public", e.target.value)}>
            <option value="">الكل</option>
            <option value="true">عامة</option>
            <option value="false">خاصة</option>
          </select>
        </label>
        <label className="field-label">
          الهيئة
          <select className="field" value={filters.directorate_id} onChange={(e) => set("directorate_id", e.target.value)}>
            <option value="">الكل</option>
            {directorates.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.hierarchy_path ?? item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          الأرشفة
          <select className="field" value={filters.archived} onChange={(e) => set("archived", e.target.value)}>
            <option value="false">غير مؤرشفة</option>
            <option value="true">مؤرشفة</option>
            <option value="">الكل</option>
          </select>
        </label>
        <label className="field-label">
          من تاريخ
          <input type="date" className="field" value={filters.date_from} onChange={(e) => set("date_from", e.target.value)} />
        </label>
        <label className="field-label">
          إلى تاريخ
          <input type="date" className="field" value={filters.date_to} onChange={(e) => set("date_to", e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ marginTop: 8 }} hidden={!open}>
        <button type="button" className="btn secondary" onClick={() => onChange(EMPTY_FILTERS)}>
          إعادة ضبط الفلاتر
        </button>
      </div>
      {message && (
        <div className="status error" role="alert">
          {message}
        </div>
      )}
    </div>
  );
}
