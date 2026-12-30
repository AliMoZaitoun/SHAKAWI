import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardPaste, FileUp, Search } from "lucide-react";
import { api, ApiError } from "../../shared/api/client";
import type { Complaint, EvidenceRequest } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { formatDuration } from "../../shared/formatDuration";
import { CitizenLoadError, statusText, statusBadgeStyle } from "./shared";
import { ComplaintPrintPreview } from "../employee/complaint-print/ComplaintPrintPreview";

type TrackAttachment = NonNullable<Complaint["attachments"]>[number] & {
  is_resolution?: boolean;
};

function extractTrackingCode(raw: string): string {
  const match = raw.match(/CMP-[A-Z0-9]+/i);
  return (match ? match[0] : raw.trim()).toUpperCase();
}

export function TrackPage() {
  const { tText } = useI18n();
  const urlParams = new URLSearchParams(window.location.search);
  const initial = urlParams.get("code")?.trim() ?? "";
  const authorityId = urlParams.get("authority_id")?.trim() ?? "";
  const [code, setCode] = useState(initial);
  const [active, setActive] = useState(initial);
  const [helperError, setHelperError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const query = useQuery({
    queryKey: ["track", active, authorityId],
    queryFn: () =>
      api<Complaint>(
        `/complaints/track/${encodeURIComponent(active)}${
          authorityId ? `?guid=${encodeURIComponent(authorityId)}` : ""
        }`,
      ),
    enabled: !!active,
    retry: false,
  });

  async function handlePaste() {
    setHelperError("");
    try {
      const text = await navigator.clipboard.readText();
      const extracted = extractTrackingCode(text);
      if (!extracted) {
        setHelperError(tText("الحافظة فارغة. انسخ رمز المتابعة أولاً."));
        return;
      }
      setCode(extracted);
      setActive(extracted);
    } catch {
      setHelperError(tText("تعذر اللصق تلقائيًا. اضغط داخل الحقل ثم اختر «لصق»."));
    }
  }

  async function handleCodeFile(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    setHelperError("");

    if (file.size > 100 * 1024) {
      setHelperError(tText("الملف المختار كبير جدًا. اختر ملف رمز المتابعة النصي (.txt)."));
      return;
    }

    try {
      const content = await file.text();
      const extracted = extractTrackingCode(content) || extractTrackingCode(file.name);
      if (!extracted || !extracted.startsWith("CMP-")) {
        setHelperError(tText("لم يُعثر على رمز متابعة صالح داخل الملف."));
        return;
      }
      setCode(extracted);
      setActive(extracted);
    } catch {
      setHelperError(tText("تعذر قراءة الملف المختار."));
    }
  }

  return (
    <div style={{ maxWidth: 840, margin: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <section className="panel">
        <span className="eyebrow">PRIVATE TRACKING</span>
        <h1 style={{ color: "var(--brand-dark)" }}>
          <UiText source="متابعة شكوى" />
        </h1>
        <p className="muted">
          {tText("رمز المتابعة السري يمنح وصولًا لهذه الشكوى فقط. لا تحفظه على جهاز مشترك.")}
        </p>
        <form
          className="row"
          style={{ gap: 8, flexWrap: "wrap" }}
          onSubmit={(event) => {
            event.preventDefault();
            setHelperError("");
            const cleaned = extractTrackingCode(code);
            setCode(cleaned);
            setActive(cleaned);
          }}
        >
          <input
            aria-label={tText("رمز المتابعة")}
            className="field code"
            dir="ltr"
            required
            style={{ flex: 1, minWidth: 220 }}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="CMP-…"
          />
          <button className="btn">
            <Search size={16} />
            <UiText source="استعلام" />
          </button>
        </form>

        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button type="button" className="btn secondary" onClick={() => void handlePaste()}>
            <ClipboardPaste size={16} />
            {tText("لصق الرمز")}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,text/plain"
            hidden
            onChange={(event) => {
              void handleCodeFile(event.target.files);
              event.target.value = "";
            }}
          />
          <button
            type="button"
            className="btn secondary"
            onClick={() => fileInputRef.current?.click()}
          >
            <FileUp size={16} />
            {tText("رفع ملف الرمز (.txt)")}
          </button>
        </div>

        {helperError && (
          <div className="status error" role="alert" style={{ marginTop: 10 }}>
            {helperError}
          </div>
        )}

        {query.isLoading && (
          <div className="skeleton" style={{ marginTop: 20 }} aria-label={tText("تحميل")} />
        )}
        {query.error && (
          <CitizenLoadError
            message={
              query.error instanceof ApiError
                ? query.error.message
                : tText("لم يتم العثور على الشكوى.")
            }
            onRetry={() => void query.refetch()}
          />
        )}
      </section>

      {query.data && <TrackCard complaint={query.data} />}
    </div>
  );
}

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

function TrackCard({ complaint }: { complaint: Complaint }) {
  const { lang, tText } = useI18n();
  const [reply, setReply] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const submissionKey = useRef(crypto.randomUUID());
  const evidence = useQuery({
    queryKey: ["evidence", complaint.id],
    queryFn: () => api<EvidenceRequest[]>(`/complaints/${complaint.id}/evidence`),
    enabled: !!complaint.id,
    retry: false,
  });

  const visibleNotes = useMemo(() => {
    return (complaint.notes ?? []).filter((note) => {
      if (note.is_internal) return false;
      const audience = (note as { audience?: string }).audience;
      if (!audience) return true;
      return audience === "private" || audience === "public";
    });
  }, [complaint.notes]);

  const resolutionAttachments = useMemo(() => {
    return ((complaint.attachments ?? []) as TrackAttachment[]).filter((file) =>
      Boolean(file.is_resolution),
    );
  }, [complaint.attachments]);

  const resolvedInfo = useMemo(() => {
    if (
      complaint.status !== "RESOLVED" &&
      complaint.status !== "REJECTED" &&
      !complaint.resolution_report &&
      resolutionAttachments.length === 0
    ) {
      return null;
    }

    const c = complaint as Complaint & {
      resolved_at?: string | null;
      updated_at?: string | null;
    };
    const resolvedAtStr =
      complaint.status === "RESOLVED" ? (c.resolved_at ?? c.updated_at ?? null) : null;
    const dateText =
      resolvedAtStr && !Number.isNaN(new Date(resolvedAtStr).getTime())
        ? new Date(resolvedAtStr).toLocaleString(lang)
        : "";
    const durationText = formatElapsed(complaint.created_at, resolvedAtStr, lang);

    return { dateText, durationText };
  }, [complaint, lang, resolutionAttachments.length]);

  async function sendReply(event: React.FormEvent<HTMLFormElement>, requestId: number) {
    event.preventDefault();
    if (!reply.trim() && files.length === 0) {
      setNotice(tText("أضف نصًا للرد أو أرفق ملفًا واحدًا على الأقل."));
      return;
    }
    const invalidFile = files.find(
      (file) =>
        file.size > 10 * 1024 * 1024 ||
        !(file.type.startsWith("image/") || file.type === "application/pdf"),
    );
    if (files.length > 5 || invalidFile) {
      setNotice(tText("اختر حتى خمسة ملفات صور أو PDF، بحد أقصى 10 ميغابايت لكل ملف."));
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const data = new FormData();
      data.append("text", reply);
      data.append("submission_key", submissionKey.current);
      files.forEach((file) => data.append("files", file));
      await api(`/complaints/${complaint.id}/evidence/${requestId}/reply`, {
        method: "POST",
        body: data,
      });
      setReply("");
      setFiles([]);
      submissionKey.current = crypto.randomUUID();
      setNotice(tText("تم استلام الرد."));
      await evidence.refetch();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : tText("تعذر إرسال الرد. بقي النص والملفات محفوظة لإعادة المحاولة."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="panel">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="badge" style={statusBadgeStyle(complaint.status)}>
            {statusText(complaint.status, lang)}
          </span>
          <span className="code">{complaint.tracking_code}</span>
        </div>
        <h2 style={{ marginTop: 18 }}>{complaint.title}</h2>
        <p className="muted">{complaint.details}</p>
        <div className="row">
          <span className="badge">{complaint.category}</span>
          <span className="muted">{new Date(complaint.created_at).toLocaleDateString(lang)}</span>
          <ComplaintPrintPreview complaint={complaint} audience="citizen" />
        </div>
        {complaint.complaint_type && (
          <div className="status info" style={{ marginTop: 12 }}>
            {complaint.complaint_type.description && <p>{complaint.complaint_type.description}</p>}
            <b>{tText("المدة التقديرية")}: </b>
            {complaint.complaint_type.is_system
              ? tText("لا توجد مهلة تقديرية لهذا النوع.")
              : complaint.complaint_type.sla_duration_minutes
                ? formatDuration(complaint.complaint_type.sla_duration_minutes, lang)
                : tText("لم تُحدد المدة لهذا النوع بعد.")}
            {!complaint.complaint_type.is_system &&
              complaint.complaint_type.sla_duration_minutes && (
                <small className="muted" style={{ display: "block" }}>
                  {tText("مدة متواصلة من وقت تقديم الشكوى، وليست أيام دوام.")}
                </small>
              )}
          </div>
        )}
        <div style={{ marginTop: 20 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <b>{tText("تقدم المعالجة")}</b>
            <b>{complaint.progress}%</b>
          </div>
          <div className="progress">
            <span style={{ width: `${complaint.progress}%` }} />
          </div>
        </div>

        {resolvedInfo && (
          <div
            className={`status ${complaint.status === "REJECTED" ? "error" : "success"}`}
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
            {resolutionAttachments.length > 0 && (
              <div style={{ marginTop: 4 }}>
                <b style={{ display: "block", marginBottom: 6 }}>{tText("مرفقات الحل")}</b>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  {resolutionAttachments.map((file) =>
                    file.is_available === false || !file.file_url ? (
                      <span className="badge" key={file.id}>
                        {tText("المرفق غير متاح")}
                      </span>
                    ) : (
                      <a
                        className="badge"
                        key={file.id}
                        href={file.file_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {file.name || tText("ملف مرفق")}
                      </a>
                    ),
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {visibleNotes.length > 0 && (
        <section className="panel">
          <h3 style={{ marginTop: 0 }}>
            {tText("التحديثات والملاحظات")} ({visibleNotes.length})
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {visibleNotes.map((note) => {
              const audience = (note as { audience?: string }).audience;
              const audienceLabel =
                audience === "public"
                  ? lang === "en"
                    ? "Public"
                    : "عامة"
                  : audience === "private"
                    ? lang === "en"
                      ? "For you"
                      : "موجّهة لك"
                    : "";

              return (
                <article
                  className="status info"
                  key={note.id}
                  style={{ margin: 0, display: "flex", flexDirection: "column", gap: 6 }}
                >
                  <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{note.note}</p>
                  <div className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {audienceLabel && <span className="badge">{audienceLabel}</span>}
                    <small className="muted">
                      {new Date(note.created_at).toLocaleString(lang)}
                    </small>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {(evidence.isLoading || evidence.error || (evidence.data && evidence.data.length > 0)) && (
        <section className="panel" style={{ background: "#fafbf8" }}>
          <h3 style={{ marginTop: 0 }}>
            <UiText source="استكمال الأدلة" />
          </h3>
          <p className="muted">
            {tText(
              "يمكنك الرد على طلبات الأدلة وإرفاق صور أو PDF (حتى خمسة ملفات). لا يفتح الرمز ملفات الهوية.",
            )}
          </p>
          {evidence.isLoading && <div className="skeleton" aria-label={tText("تحميل")} />}
          {evidence.error && (
            <div role="alert" className="status error">
              {tText("تعذر تحميل طلبات الأدلة.")}
            </div>
          )}
          {evidence.data?.map((request) => (
            <article className="status info" key={request.id}>
              <p>{request.prompt}</p>
              <span className="badge">{request.status}</span>
              {request.replies.map((item) => (
                <div className="status success" key={item.id}>
                  {item.text}
                  {item.attachments.map((file) =>
                    file.is_available === false || !file.file_url ? (
                      <span key={file.id} className="badge">
                        {tText("حُذف محتوى الملف وفق سياسة الاحتفاظ؛ بقي سجل الشكوى محفوظًا")}
                      </span>
                    ) : (
                      <a
                        key={file.id}
                        href={file.file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="badge"
                      >
                        {tText("ملف مرفق")}
                      </a>
                    ),
                  )}
                </div>
              ))}
              {request.status === "pending" && (
                <form onSubmit={(event) => void sendReply(event, request.id)}>
                  <label className="field-label">
                    {tText("الرد")}
                    <textarea
                      className="field"
                      value={reply}
                      onChange={(event) => setReply(event.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    {tText("إرفاق صور أو PDF")}
                    <input
                      type="file"
                      multiple
                      accept="image/*,.pdf"
                      onChange={(event) =>
                        setFiles(Array.from(event.target.files ?? []).slice(0, 5))
                      }
                    />
                  </label>
                  <p className="muted">
                    {tText("حد أقصى خمسة ملفات؛ النص والملفات يبقيان عند فشل الإرسال.")}
                  </p>
                  <button className="btn" disabled={busy}>
                    {busy ? <UiText source="جارٍ الإرسال…" /> : <UiText source="إرسال الرد" />}
                  </button>
                </form>
              )}
            </article>
          ))}
          {notice && (
            <div role="status" className="status info">
              {notice}
            </div>
          )}
        </section>
      )}
    </>
  );
}