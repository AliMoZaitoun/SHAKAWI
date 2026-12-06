import { useState } from "react";
import { ApiError, api } from "../../shared/api/client";
import { downloadFile } from "../../shared/api/download";

type Result = { text: string; error: boolean };

/** Export a translation template, fill it in Excel, then validate (dry run) and upload. */
export function TranslationExcel({ languageCode }: { languageCode: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  async function send(dryRun: boolean) {
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    try {
      const data = await api<{ valid_rows?: number; saved?: number }>(
        `/admin/translations-template.xlsx?dry_run=${dryRun}`,
        { method: "POST", body },
      );
      setResult({
        text: dryRun ? `التحقق ناجح: ${data.valid_rows} صف جاهز (لم يُحفظ شيء)` : `تم حفظ ${data.saved} ترجمة`,
        error: false,
      });
    } catch (cause) {
      const detail = cause instanceof ApiError ? cause.detail : null;
      const payload = detail && typeof detail === "object" ? detail as Record<string, unknown> : {};
      const errors = Array.isArray(payload.errors) ? payload.errors as { row: number; error: string }[] : [];
      const rows = errors.map((e) => `سطر ${e.row}: ${e.error}`).join("\n");
      const message = typeof payload.message === "string" ? payload.message : cause instanceof Error ? cause.message : "فشل الرفع";
      setResult({ text: rows ? `${message}\n${rows}` : message, error: true });
    }
  }

  return (
    <div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <button
          className="btn secondary"
          type="button"
          onClick={() =>
            downloadFile(`/admin/translations-template.xlsx?language=${encodeURIComponent(languageCode)}`, `${languageCode}-translations.xlsx`).catch((e) =>
              setResult({ text: String(e.message), error: true }),
            )
          }
        >
          تنزيل القالب
        </button>
        <label className="field-label">ملف الترجمة
          <input className="field" type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <button className="btn secondary" type="button" disabled={!file} onClick={() => void send(true)}>
          تحقق فقط
        </button>
        <button className="btn" type="button" disabled={!file} onClick={() => void send(false)}>
          رفع وحفظ
        </button>
      </div>
      {result && (
        <pre className={`status ${result.error ? "error" : "success"}`} style={{ whiteSpace: "pre-wrap" }}>
          {result.text}
        </pre>
      )}
    </div>
  );
}
