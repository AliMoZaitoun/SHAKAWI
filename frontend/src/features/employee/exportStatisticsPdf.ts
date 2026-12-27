type PdfAnalytics = {
  total: number;
  counts_by_status: Record<string, number>;
  counts_by_category: { label: string; count: number }[];
  counts_by_priority: Record<string, number>;
  resolution_rate: number;
  average_progress: number;
  filters: { start_date: string; end_date: string };
};

const STATUS_META: Record<string, { ar: string; en: string; color: string }> = {
  PENDING: { ar: "قيد الانتظار", en: "Pending", color: "#b45309" },
  IN_PROGRESS: { ar: "قيد المعالجة", en: "In progress", color: "#1d4ed8" },
  RESOLVED: { ar: "تمت المعالجة", en: "Resolved", color: "#15803d" },
  REJECTED: { ar: "مرفوضة", en: "Rejected", color: "#b91c1c" },
};

const PRIORITY_META: Record<string, { ar: string; en: string; color: string }> = {
  URGENT: { ar: "عاجلة", en: "Urgent", color: "#dc2626" },
  HIGH: { ar: "عالية", en: "High", color: "#d97706" },
  MEDIUM: { ar: "متوسطة", en: "Medium", color: "#1f4e5f" },
  LOW: { ar: "منخفضة", en: "Low", color: "#059669" },
};

function esc(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shareColor(pct: number) {
  if (pct >= 35) return "#dc2626";
  if (pct >= 20) return "#d97706";
  if (pct >= 10) return "#1f4e5f";
  return "#64748b";
}

function fmtNum(value: number, lang: string) {
  return new Intl.NumberFormat(lang === "en" ? "en" : "ar").format(value);
}

function fmtPct(value: number, lang: string) {
  return new Intl.NumberFormat(lang === "en" ? "en" : "ar", { maximumFractionDigits: 2 }).format(
    value,
  );
}

function renderBars(
  rows: { label: string; count: number; color: string }[],
  total: number,
  lang: string,
) {
  if (!rows.length) {
    return `<p style="margin:0;color:#64748b;font-size:12px;">${
      lang === "en" ? "No data" : "لا توجد بيانات"
    }</p>`;
  }
  const max = Math.max(...rows.map((r) => r.count), 1);
  return rows
    .map((row) => {
      const pct = total > 0 ? (row.count / total) * 100 : 0;
      const width = row.count > 0 ? Math.max(3, (row.count / max) * 100) : 0;
      return `
        <div style="margin-bottom:9px;page-break-inside:avoid;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:4px;">
            <span style="display:inline-flex;align-items:center;gap:6px;color:#0f172a;font-weight:600;">
              <span style="width:8px;height:8px;border-radius:999px;background:${row.color};display:inline-block;"></span>
              ${esc(row.label)}
            </span>
            <span style="color:#334155;">
              <strong>${fmtNum(row.count, lang)}</strong>
              <span style="color:#64748b;font-size:11px;margin-inline-start:6px;">(${fmtPct(pct, lang)}%)</span>
            </span>
          </div>
          <div style="height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
            <div style="height:100%;width:${width}%;background:${row.color};border-radius:999px;"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

export async function exportStatisticsPdf(
  data: PdfAnalytics,
  options: { lang: string; directorateName: string },
) {
  const { lang, directorateName } = options;
  const isEn = lang === "en";
  const html2pdfModule = await import("html2pdf.js");
  const html2pdf = html2pdfModule.default ?? html2pdfModule;

  const sortedCategories = [...data.counts_by_category]
    .sort((a, b) => b.count - a.count)
    .map((item) => {
      const pct = data.total > 0 ? (item.count / data.total) * 100 : 0;
      return { label: item.label, count: item.count, color: shareColor(pct) };
    });

  const priorityRows = Object.entries(data.counts_by_priority).map(([key, count]) => {
    const meta = PRIORITY_META[key];
    return {
      label: meta ? (isEn ? meta.en : meta.ar) : key,
      count,
      color: meta?.color ?? "#64748b",
    };
  });

  const statusRows = Object.entries(data.counts_by_status).map(([key, count]) => {
    const meta = STATUS_META[key];
    return {
      label: meta ? (isEn ? meta.en : meta.ar) : key,
      count,
      color: meta?.color ?? "#475569",
    };
  });

  const printedAt = new Date().toLocaleString(isEn ? "en" : "ar");
  const periodText = `${data.filters.start_date} – ${data.filters.end_date}`;

  const container = document.createElement("div");
  container.dir = isEn ? "ltr" : "rtl";
  container.style.cssText =
    "position:fixed;left:-99999px;top:0;width:740px;background:#ffffff;color:#0f172a;font-family:inherit;box-sizing:border-box;";

  container.innerHTML = `
    <div style="padding:20px;box-sizing:border-box;background:#ffffff;">
      <div style="background:#1f4e5f;color:#ffffff;border-radius:10px;padding:18px 20px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-size:11px;opacity:0.85;margin-bottom:4px;">${
            isEn ? "SERVICE PERFORMANCE REPORT" : "تقرير أداء الشكاوى"
          }</div>
          <h1 style="margin:0;font-size:21px;font-weight:700;">${
            isEn ? "Complaints Statistics" : "إحصائيات الشكاوى"
          }</h1>
        </div>
        <div style="text-align:${isEn ? "right" : "left"};font-size:11px;opacity:0.9;line-height:1.6;">
          <div>${isEn ? "Generated on" : "تاريخ التوليد"}</div>
          <strong>${esc(printedAt)}</strong>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;gap:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:10px 14px;margin-bottom:16px;font-size:12px;">
        <div><strong>${isEn ? "Directorate" : "المديرية"}:</strong> ${esc(directorateName)}</div>
        <div dir="ltr"><strong>${isEn ? "Period" : "الفترة"}:</strong> ${esc(periodText)}</div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px;">
        <div style="background:#1f4e5f;color:#ffffff;border-radius:8px;padding:14px;">
          <div style="font-size:11px;opacity:0.85;">${isEn ? "Total complaints" : "إجمالي الشكاوى"}</div>
          <div style="font-size:24px;font-weight:700;margin-top:4px;">${fmtNum(data.total, lang)}</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:14px;">
          <div style="font-size:11px;color:#475569;">${isEn ? "Resolution rate" : "معدل الحل"}</div>
          <div style="font-size:24px;font-weight:700;margin-top:4px;color:#15803d;">${fmtPct(data.resolution_rate, lang)}%</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:14px;">
          <div style="font-size:11px;color:#475569;">${isEn ? "Average progress" : "متوسط التقدم"}</div>
          <div style="font-size:24px;font-weight:700;margin-top:4px;color:#1f4e5f;">${fmtPct(data.average_progress, lang)}%</div>
        </div>
      </div>

      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:14px;margin-bottom:14px;page-break-inside:avoid;">
        <h2 style="margin:0 0 12px;font-size:14px;color:#1f4e5f;">${
          isEn ? "By status" : "توزيع حالات الشكاوى"
        }</h2>
        ${renderBars(statusRows, data.total, lang)}
      </div>

      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:14px;margin-bottom:14px;page-break-inside:avoid;">
        <h2 style="margin:0 0 12px;font-size:14px;color:#1f4e5f;">${
          isEn ? "By priority" : "توزيع حسب الأولوية"
        }</h2>
        ${renderBars(priorityRows, data.total, lang)}
      </div>

      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:14px;page-break-inside:avoid;">
        <h2 style="margin:0 0 12px;font-size:14px;color:#1f4e5f;">${
          isEn ? "By category" : "توزيع حسب التصنيف"
        }</h2>
        ${renderBars(sortedCategories, data.total, lang)}
      </div>
    </div>
  `;

  document.body.appendChild(container);
  try {
    const filename = `statistics-${data.filters.start_date}_${data.filters.end_date}.pdf`;
    await html2pdf()
      .set({
        margin: [8, 8, 8, 8],
        filename,
        image: { type: "jpeg", quality: 0.96 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          backgroundColor: "#ffffff",
          logging: false,
        },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        pagebreak: { mode: ["css", "legacy"] },
      })
      .from(container)
      .save();
  } finally {
    container.remove();
  }
}
