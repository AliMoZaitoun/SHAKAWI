import { ChevronDown, ChevronUp, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { downloadFile } from "../../shared/api/download";
import { useDirectorates, useResource } from "../../shared/api/hooks";
import type { ComplaintType } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { complaintStatusLabel } from "./permissions";

export type ComplaintFilterValues = {
  status: string;
  complaint_type_id: string;
  date_from: string;
  date_to: string;
  priority: string;
  is_public: string;
  directorate_id: string;
  archived: string;
  national_id: string;
};

export const EMPTY_FILTERS: ComplaintFilterValues = {
  status: "",
  complaint_type_id: "",
  date_from: "",
  date_to: "",
  priority: "",
  is_public: "",
  directorate_id: "",
  archived: "false",
  national_id: "",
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
}: {
  filters: ComplaintFilterValues;
  onChange: (next: ComplaintFilterValues) => void;
}) {
  const { lang, tText } = useI18n();
  const directorates = useDirectorates(lang);
  const complaintTypes = useResource<ComplaintType[]>("/complaint-types", lang);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(() => localStorage.getItem("complaint-filters-open") !== "0");
  const [nationalIdInput, setNationalIdInput] = useState(filters.national_id);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setNationalIdInput(filters.national_id);
  }, [filters.national_id]);

  useEffect(() => {
    const cleaned = nationalIdInput.trim();
    if (cleaned === filtersRef.current.national_id) return;
    if (cleaned !== "" && cleaned.length !== 11) return;

    const timer = setTimeout(() => {
      if (cleaned !== filtersRef.current.national_id) {
        onChangeRef.current({ ...filtersRef.current, national_id: cleaned });
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [nationalIdInput]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    localStorage.setItem("complaint-filters-open", next ? "1" : "0");
  };
  const activeCount = Object.entries(filters).filter(
    ([key, value]) => value && !(key === "archived" && value === "false"),
  ).length;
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
      setMessage(error instanceof Error ? error.message : tText("تعذر تنزيل الملف"));
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn secondary" aria-expanded={open} onClick={toggle}>
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}{" "}
          {open ? tText("إخفاء الفلاتر") : tText("إظهار الفلاتر")}
          {!open && activeCount > 0 ? ` (${activeCount})` : ""}
        </button>
        <button type="button" className="btn secondary" onClick={() => void exportAs("xlsx")}>
          <Download size={15} /> {tText("تصدير Excel")}
        </button>
        {/* <button type="button" className="btn secondary" onClick={() => void exportAs("pdf")}>
          <Download size={15} /> {tText("تصدير PDF")}
        </button> */}
      </div>
      <div className="form-grid complaint-filters-grid" hidden={!open} style={{ marginTop: 8 }}>
        <label className="field-label">
          {tText("الرقم الوطني")}
          <input
            type="text"
            inputMode="numeric"
            maxLength={11}
            dir="ltr"
            className="field"
            value={nationalIdInput}
            placeholder={tText("أدخل 11 رقماً")}
            onChange={(e) => setNationalIdInput(e.target.value.replace(/\D/g, "").slice(0, 11))}
          />
          {nationalIdInput.length > 0 && nationalIdInput.length < 11 && (
            <small className="muted">
              {tText("أدخل الرقم الوطني كاملاً")} ({nationalIdInput.length}/11)
            </small>
          )}
        </label>
        <label className="field-label">
          {tText("الحالة")}
          <select
            className="field"
            value={filters.status}
            onChange={(e) => set("status", e.target.value)}
          >
            <option value="">{tText("الكل")}</option>
            {["PENDING", "IN_PROGRESS", "RESOLVED", "REJECTED"].map((item) => (
              <option key={item} value={item}>
                {complaintStatusLabel(item, lang)}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {tText("النوع")}
          <select
            className="field"
            value={filters.complaint_type_id}
            onChange={(e) => set("complaint_type_id", e.target.value)}
          >
            <option value="">{tText("الكل")}</option>
            {(complaintTypes.data ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {tText(item.name)}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {tText("الأولوية")}
          <select
            className="field"
            value={filters.priority}
            onChange={(e) => set("priority", e.target.value)}
          >
            <option value="">{tText("الكل")}</option>
            {PRIORITIES.map(([value, label]) => (
              <option key={value} value={value}>
                {tText(label)}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {tText("عامة / خاصة")}
          <select
            className="field"
            value={filters.is_public}
            onChange={(e) => set("is_public", e.target.value)}
          >
            <option value="">{tText("الكل")}</option>
            <option value="true">{tText("عامة")}</option>
            <option value="false">{tText("خاصة")}</option>
          </select>
        </label>
        <label className="field-label">
          {tText("الهيئة")}
          <select
            className="field"
            value={filters.directorate_id}
            onChange={(e) => set("directorate_id", e.target.value)}
          >
            <option value="">{tText("الكل")}</option>
            {directorates.data?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.hierarchy_path ?? item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {tText("الأرشفة")}
          <select
            className="field"
            value={filters.archived}
            onChange={(e) => set("archived", e.target.value)}
          >
            <option value="false">{tText("غير مؤرشفة")}</option>
            <option value="true">{tText("مؤرشفة")}</option>
            <option value="">{tText("الكل")}</option>
          </select>
        </label>
        <label className="field-label">
          {tText("من تاريخ")}
          <input
            type="date"
            className="field"
            value={filters.date_from}
            onChange={(e) => set("date_from", e.target.value)}
          />
        </label>
        <label className="field-label">
          {tText("إلى تاريخ")}
          <input
            type="date"
            className="field"
            value={filters.date_to}
            onChange={(e) => set("date_to", e.target.value)}
          />
        </label>
      </div>
      <div className="row" style={{ marginTop: 8 }} hidden={!open}>
        <button type="button" className="btn secondary" onClick={() => onChange(EMPTY_FILTERS)}>
          {tText("إعادة ضبط الفلاتر")}
        </button>
      </div>
      <br />
      {message && (
        <div className="status error" role="alert">
          {message}
        </div>
      )}
    </div>
  );
}
