import { useI18n } from "../../shared/i18n/I18n";
import type { ComplaintType, Page } from "../../shared/api/types";
import type { CSSProperties } from "react";

export type PublicComplaint = {
  id: number;
  public_text_hidden: boolean;
  title: string;
  details: string;
  category: string;
  complaint_type?: ComplaintType | null;
  directorate_id: number;
  status: string;
  priority: string;
  progress: number;
  created_at: string;
  resolution_report: string;
  resolved_at?: string | null;
  updated_at?: string | null;
  notes: { note: string; created_at: string }[];
};

export type PublicPageData = Page<PublicComplaint> & { page_size: number; pages: number };

export function statusText(status: string, lang: string): string {
  const labels =
    lang === "ar"
      ? {
          PENDING: "جديدة",
          IN_PROGRESS: "قيد المعالجة",
          RESOLVED: "تمت المعالجة",
          REJECTED: "مرفوضة",
        }
      : { PENDING: "New", IN_PROGRESS: "In progress", RESOLVED: "Resolved", REJECTED: "Rejected" };
  return labels[status as keyof typeof labels] ?? status;
}

export function statusBadgeStyle(status: string): CSSProperties {
  switch (status) {
    case "RESOLVED":
      return {
        background: "#dcfce7",
        color: "#166534",
        border: "1px solid #bbf7d0",
      };
    case "IN_PROGRESS":
      return {
        background: "#fef3c7",
        color: "#92400e",
        border: "1px solid #fde68a",
      };
    case "PENDING":
      return {
        background: "#e0f2fe",
        color: "#075985",
        border: "1px solid #bae6fd",
      };
    case "REJECTED":
      return {
        background: "#fee2e2",
        color: "#991b1b",
        border: "1px solid #fecaca",
      };
    default:
      return {
        background: "#f1f5f9",
        color: "#334155",
        border: "1px solid #e2e8f0",
      };
  }
}

export function CitizenLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { tText } = useI18n();
  return (
    <div role="alert" className="status error">
      {message}{" "}
      <button className="btn secondary" onClick={onRetry} type="button">
        {tText("إعادة المحاولة")}
      </button>
    </div>
  );
}

export function PanelLoading() {
  return (
    <div className="grid">
      <div className="skeleton" />
      <div className="skeleton" />
    </div>
  );
}
