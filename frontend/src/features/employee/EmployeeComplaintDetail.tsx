import { useState, useMemo, useRef } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Paperclip,
  X,
  Check,
  Copy,
  Trash2,
  MapPin,
  ExternalLink,
} from "lucide-react";
import { useConfirm } from "@/shared/ui/ConfirmDialog";
import { api } from "../../shared/api/client";
import { useResource, useSession } from "../../shared/api/hooks";
import type {
  Complaint,
  ComplaintType,
  Directorate,
  HistoryEvent,
  Page,
  SessionEmployee,
} from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { Modal } from "../../shared/ui/Modal";
import { NotesPanel } from "./NotesPanel";
import { CitizenPanel, OtherCitizenComplaintsPanel } from "./CitizenPanel";
import { EmployeeLoadError } from "./EmployeeLoadError";
import { StaffGate } from "./StaffGate";
import { STATUS_COLORS } from "./ComplaintFilters";
import { complaintStatusLabel, hasGlobalPermission, hasPermission } from "./permissions";
import { ComplaintPrintPreview } from "./complaint-print/ComplaintPrintPreview";
import { prepareUploadFile } from "../../shared/files/compressFile";

const STATUSES = ["PENDING", "IN_PROGRESS", "RESOLVED", "REJECTED"];
const PRIORITIES: [string, string][] = [
  ["LOW", "منخفضة"],
  ["MEDIUM", "متوسطة"],
  ["HIGH", "عالية"],
  ["URGENT", "عاجلة"],
];
const TICKS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const HISTORY_VISIBLE_LIMIT = 5;
const MAX_ATTACHMENT_MB = 10; // عدّلها لتطابق الحد المسموح في السيرفر (uploads.py)
const MAX_ATTACHMENT_BYTES = MAX_ATTACHMENT_MB * 1024 * 1024;

type StaffAttachment = NonNullable<Complaint["attachments"]>[number] & {
  is_resolution?: boolean;
};

export function EmployeeComplaintDetail() {
  const { id } = useParams();
  const session = useSession();
  return (
    <StaffGate>
      <ComplaintDetail id={id ?? ""} session={session.data} />
    </StaffGate>
  );
}

function ComplaintSwitcher({ id }: { id: string }) {
  const { tText } = useI18n();
  const navigate = useNavigate();
  const list = useQuery({
    queryKey: ["employee-complaints", "switcher"],
    queryFn: () => api<Complaint[]>("/complaints/?archived=false"),
    retry: false,
  });
  if (!list.data?.length) return null;
  const items = list.data;
  return (
    <label className="field-label" style={{ minWidth: 260, flex: 1 }}>
      {tText("الانتقال إلى شكوى أخرى")}
      <select
        className="field"
        value={items.some((c) => String(c.id) === id) ? id : ""}
        onChange={(event) => {
          if (event.target.value) navigate(`/employee/complaints/${event.target.value}`);
        }}
      >
        {!items.some((c) => String(c.id) === id) && <option value="">—</option>}
        {items.map((c) => (
          <option key={c.id} value={c.id}>
            {c.tracking_code} — {c.title}
          </option>
        ))}
      </select>
    </label>
  );
}

function ComplaintDetail({ id, session }: { id: string; session?: SessionEmployee }) {
  const { lang, tText } = useI18n();
  const cache = useQueryClient();
  const resolutionFileInputRef = useRef<HTMLInputElement>(null);
  const complaintQuery = useQuery({
    queryKey: ["employee-complaint", id],
    queryFn: () => api<Complaint>(`/complaints/${id}`),
    enabled: !!id,
    retry: false,
  });
  const [copiedCode, setCopiedCode] = useState(false);

  async function copyTrackingCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setMessage(tText("تعذر نسخ رمز الشكوى."));
    }
  }
  const history = useQuery({
    queryKey: ["complaint-history", id],
    queryFn: () => api<HistoryEvent[] | Page<HistoryEvent>>(`/complaints/${id}/history`),
    enabled: !!complaintQuery.data,
    retry: false,
  });
  const [form, setForm] = useState<{
    status: string | null;
    progress: number | null;
    priority: string | null;
    resolution_report: string | null;
    reason: string;
  }>({ status: null, progress: null, priority: null, resolution_report: null, reason: "" });
  const [resolutionFiles, setResolutionFiles] = useState<File[]>([]);
  const [resolutionFileError, setResolutionFileError] = useState("");
  const [note, setNote] = useState("");
  const [audience, setAudience] = useState<"internal" | "private" | "public">("internal");
  const [transferId, setTransferId] = useState("");
  const [transferTypeId, setTransferTypeId] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [dialog, setDialog] = useState<null | "note" | "transfer">(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const directorates = useResource<Directorate[]>("/directorates", lang);
  const transferTypes = useResource<ComplaintType[]>(
    `/complaint-types?directorate_id=${transferId || "0"}`,
    lang,
    !!transferId,
  );

  const complaint = complaintQuery.data;
  const currentDirectorateId = complaint?.directorate_id;

  const loc = complaint;
  const hasGps = loc?.latitude != null && loc?.longitude != null;
  const mapUrl = hasGps ? `https://maps.google.com/?q=${loc.latitude},${loc.longitude}` : "";

  const hasTransferTargets = useMemo(() => {
    if (!currentDirectorateId) return false;
    const list = directorates.data ?? [];
    return list.some((dir) => dir.id !== currentDirectorateId);
  }, [directorates.data, currentDirectorateId]);

  const historyItems = useMemo(
    () => (Array.isArray(history.data) ? history.data : (history.data?.items ?? [])),
    [history.data],
  );

  const resolvedInfo = useMemo(() => {
    if (!complaint || complaint.status !== "RESOLVED") return null;

    const c = complaint as Complaint & {
      resolved_at?: string | null;
      updated_at?: string | null;
      created_at?: string | null;
    };

    // يفضّل resolved_at لو موجود، وإلا آخر حدث في السجل، وإلا updated_at
    const resolvedFromHistory = [...historyItems]
      .reverse()
      .find((ev) => /RESOLVED|تمت المعالجة|محلول/i.test(ev.event))?.created_at;

    const resolvedAtStr = c.resolved_at ?? resolvedFromHistory ?? c.updated_at;
    if (!resolvedAtStr) return null;

    const resolvedDate = new Date(resolvedAtStr);
    const createdDate = c.created_at ? new Date(c.created_at) : null;
    if (Number.isNaN(resolvedDate.getTime())) return null;

    let durationText = "";
    if (createdDate && !Number.isNaN(createdDate.getTime())) {
      const diffMs = Math.max(0, resolvedDate.getTime() - createdDate.getTime());
      const days = Math.floor(diffMs / 86_400_000);
      const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);

      if (days === 0) {
        durationText =
          hours <= 1
            ? lang === "en"
              ? "Less than 1 hour"
              : "أقل من ساعة"
            : lang === "en"
              ? `${hours} hours`
              : `${hours} ساعات`;
      } else if (days === 1) {
        durationText = lang === "en" ? "1 day" : "يوم واحد";
      } else if (days === 2) {
        durationText = lang === "en" ? "2 days" : "يومان";
      } else if (days <= 10) {
        durationText = lang === "en" ? `${days} days` : `${days} أيام`;
      } else {
        durationText = lang === "en" ? `${days} days` : `${days} يومًا`;
      }
    }

    return {
      dateText: resolvedDate.toLocaleString(lang),
      durationText,
    };
  }, [complaint, historyItems, lang]);

  if (complaintQuery.isLoading) return <div className="skeleton" />;
  if (complaintQuery.error) {
    return (
      <EmployeeLoadError error={complaintQuery.error} retry={() => void complaintQuery.refetch()} />
    );
  }
  if (!complaint) return null;

  const archived = (complaint as Complaint & { is_archived?: boolean }).is_archived;
  const status = form.status ?? complaint.status;
  const progress = form.progress ?? complaint.progress;
  const priority = form.priority ?? complaint.priority;
  const showResolution = status === "RESOLVED" || progress === 100;
  const showResolutionUpload = status === "RESOLVED" || status === "REJECTED";

  const visibleHistory = showAllHistory
    ? historyItems
    : historyItems.slice(0, HISTORY_VISIBLE_LIMIT);

  const allAttachments = (complaint.attachments ?? []) as StaffAttachment[];
  const complaintAttachments = allAttachments.filter((file) => !file.is_resolution);
  const resolutionAttachments = allAttachments.filter((file) => Boolean(file.is_resolution));

  function handlePickResolutionFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setResolutionFileError("");
    const accepted: File[] = [];
    const rejectedNames: string[] = [];

    Array.from(fileList).forEach((file) => {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        rejectedNames.push(file.name);
      } else {
        accepted.push(file);
      }
    });

    if (rejectedNames.length) {
      setResolutionFileError(
        `${tText("الملفات التالية تتجاوز الحجم المسموح")} (${MAX_ATTACHMENT_MB} MB): ${rejectedNames.join("، ")}`,
      );
    }

    if (accepted.length) {
      setResolutionFiles((prev) => {
        const seen = new Set(prev.map((f) => `${f.name}-${f.size}-${f.lastModified}`));
        return [
          ...prev,
          ...accepted.filter((f) => !seen.has(`${f.name}-${f.size}-${f.lastModified}`)),
        ];
      });
    }
  }

  async function uploadResolutionFiles(complaintId: string) {
    for (const file of resolutionFiles) {
      const formData = new FormData();
      const readyFile = await prepareUploadFile(file);
      formData.append("file", readyFile);
      await api(`/complaints/${complaintId}/attachments/?purpose=resolution`, {
        method: "POST",
        body: formData,
      });
    }
  }

  function setStatus(next: string) {
    setForm((f) => ({ ...f, status: next, progress: next === "RESOLVED" ? 100 : f.progress }));
  }

  function setProgress(next: number) {
    setForm((f) => ({
      ...f,
      progress: next,
      status:
        next === 100
          ? "RESOLVED"
          : (f.status ?? complaint!.status) === "RESOLVED"
            ? "IN_PROGRESS"
            : f.status,
    }));
  }

  const { confirm } = useConfirm();

  async function deleteResolutionAttachment(attachmentId: number, fileName?: string) {
    const ok = await confirm({
      variant: "danger",
      title: lang === "en" ? "Delete attachment" : "حذف مرفق الحل",
      message:
        lang === "en"
          ? `Are you sure you want to remove "${fileName || "this file"}"?`
          : `هل أنت متأكد من إزالة «${fileName || "هذا الملف"}» من مرفقات الحل؟`,
      confirmText: lang === "en" ? "Delete" : "حذف",
      cancelText: lang === "en" ? "Cancel" : "إلغاء",
    });
    if (!ok) return;
    await mutate(() => api(`/complaints/${id}/attachments/${attachmentId}`, { method: "DELETE" }));
  }
  async function mutate(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      await cache.invalidateQueries({ queryKey: ["employee-complaint", id] });
      await cache.invalidateQueries({ queryKey: ["complaint-history", id] });
      setMessage(tText("تم حفظ التغيير."));
      done?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : tText("تعذر حفظ التغيير"));
    } finally {
      setBusy(false);
    }
  }

  const priorityLabel = PRIORITIES.find(([value]) => value === complaint.priority)?.[1];

  return (
    <>
      <div className="row" style={{ alignItems: "end" }}>
        <Link className="btn secondary" to="/employee/complaints">
          <ArrowLeft size={15} />
          {tText("العودة إلى السجل")}
        </Link>
        <ComplaintSwitcher id={id} />
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <ComplaintPrintPreview
          complaint={complaint}
          audience="staff"
          canSaveDefaults={hasGlobalPermission(session, "branding.manage")}
        />
        {hasPermission(session, "complaints.notes.create", complaint.directorate_id) && (
          <button type="button" className="btn secondary" onClick={() => setDialog("note")}>
            {tText("إضافة ملاحظة")}
          </button>
        )}
        {hasPermission(session, "complaints.transfer", complaint.directorate_id) &&
          hasTransferTargets && (
            <button type="button" className="btn secondary" onClick={() => setDialog("transfer")}>
              {tText("نقل الشكوى")}
            </button>
          )}
        {(hasPermission(session, "evidence.read", complaint.directorate_id) ||
          hasPermission(session, "evidence.request", complaint.directorate_id) ||
          hasPermission(session, "public.review", complaint.directorate_id)) && (
          <Link className="btn secondary" to={`/employee/complaints/${id}/tools`}>
            {tText("أدوات الأدلة والمراجعة")}
          </Link>
        )}
      </div>
      {message && (
        <div className="status info" role="status" style={{ marginTop: 12 }}>
          {message}
        </div>
      )}
      <div className="grid grid-two" style={{ marginTop: 16, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <section className="panel">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span
                className="badge"
                style={{ background: STATUS_COLORS[complaint.status] ?? "#475569", color: "#fff" }}
              >
                {complaintStatusLabel(complaint.status, lang)}
              </span>
              <div className="row" style={{ gap: 6, alignItems: "center" }}>
                <span className="code">{complaint.tracking_code}</span>
                <button
                  type="button"
                  className="btn secondary"
                  title={tText(copiedCode ? "تم النسخ" : "نسخ رمز الشكوى")}
                  aria-label={tText("نسخ رمز الشكوى")}
                  onClick={() => void copyTrackingCode(complaint.tracking_code)}
                  style={{
                    padding: "4px 7px",
                    minHeight: "unset",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  {copiedCode ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            </div>
            <h1>{complaint.title}</h1>
            <p className="muted">{complaint.details}</p>
            {(loc?.address || hasGps) && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  padding: "10px 12px",
                  margin: "12px 0",
                  borderRadius: 10,
                  background: "#f4f6f0",
                  border: "1px solid var(--line)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <MapPin size={16} style={{ color: "var(--brand-accent-ink)", flexShrink: 0 }} />
                  <span
                    dir={loc.address ? "auto" : "ltr"}
                    style={{ fontSize: 13.5, color: "var(--brand-dark)", overflowWrap: "anywhere" }}
                  >
                    {loc.address || `${loc.latitude!.toFixed(5)}, ${loc.longitude!.toFixed(5)}`}
                  </span>
                </div>
                {hasGps && (
                  <a
                    href={mapUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn secondary"
                    style={{ padding: "6px 10px", fontSize: 12, whiteSpace: "nowrap" }}
                  >
                    <ExternalLink size={14} />
                    {tText("فتح على الخريطة")}
                  </a>
                )}
              </div>
            )}
            <div className="row">
              <span className="badge">{tText(complaint.category)}</span>
              <span className="badge">
                {priorityLabel ? tText(priorityLabel) : complaint.priority}
              </span>
              <span className="badge">{tText(complaint.is_public ? "عامة" : "خاصة")}</span>
              {archived && <span className="badge">{tText("مؤرشفة")}</span>}
            </div>

            {resolvedInfo && (
              <div
                className="status success"
                role="status"
                style={{
                  marginTop: 12,
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>
                  <strong>{tText("تمت المعالجة في:")}</strong> {resolvedInfo.dateText}
                </span>
                {resolvedInfo.durationText && (
                  <span className="badge">
                    {tText("المدة المستغرقة:")} {resolvedInfo.durationText}
                  </span>
                )}
              </div>
            )}

            {complaint.citizen?.identity_check && (
              <div
                className={`status ${complaint.citizen.identity_check.status === "verified" ? "success" : ["disabled", "unchecked"].includes(complaint.citizen.identity_check.status) ? "info" : "error"}`}
                role="status"
                style={{ marginTop: 12 }}
              >
                {complaint.citizen.identity_check.status === "verified"
                  ? tText("تحقق آلي: الاسم والكنية والرقم الوطني تطابق صورة الهوية")
                  : complaint.citizen.identity_check.status === "review"
                    ? `${tText("تحتاج مراجعة هوية المواطن:")} ${complaint.citizen.identity_check.reasons}`
                    : `${tText("لم يُجرَ تحقق آلي:")} ${complaint.citizen.identity_check.reasons}`}
                <br />
                <small>{tText("الفحص الآلي مساعد فقط ولا يثبت أصالة البطاقة.")}</small>
              </div>
            )}
            <h3 style={{ marginTop: 24 }}>{tText("تحديث الشكوى")}</h3>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void mutate(
                  async () => {
                    await api(`/complaints/${id}/status?new_status=${status}`, {
                      method: "PATCH",
                      body: {
                        progress,
                        priority,
                        resolution_report: showResolution
                          ? (form.resolution_report ?? complaint.resolution_report)
                          : complaint.resolution_report,
                        reason: form.reason,
                      },
                    });
                    if (showResolutionUpload && resolutionFiles.length > 0) {
                      await uploadResolutionFiles(id);
                    }
                  },
                  () => {
                    setForm({
                      status: null,
                      progress: null,
                      priority: null,
                      resolution_report: null,
                      reason: "",
                    });
                    setResolutionFiles([]);
                    setResolutionFileError("");
                  },
                );
              }}
            >
              <label className="field-label">
                {tText("الحالة")}
                <select
                  className="field"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  {STATUSES.map((item) => (
                    <option key={item} value={item}>
                      {complaintStatusLabel(item, lang)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                {tText("الأولوية")}
                <select
                  className="field"
                  value={priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}
                >
                  {PRIORITIES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {tText(label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                {tText("نسبة التقدم:")} {progress}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={10}
                  list="progress-ticks"
                  value={progress}
                  onChange={(e) => setProgress(Number(e.target.value))}
                  style={{ width: "100%" }}
                  aria-valuetext={`${progress}%`}
                />
                <datalist id="progress-ticks">
                  {TICKS.map((tick) => (
                    <option key={tick} value={tick} label={String(tick)} />
                  ))}
                </datalist>
                <div
                  className="row"
                  aria-hidden="true"
                  style={{ justifyContent: "space-between", fontSize: 11, gap: 0 }}
                >
                  {TICKS.map((tick) => (
                    <span key={tick}>{tick}</span>
                  ))}
                </div>
              </label>
              {showResolution && (
                <label className="field-label">
                  {tText("تقرير الحل")}
                  <textarea
                    className="field"
                    value={form.resolution_report ?? complaint.resolution_report}
                    onChange={(e) => setForm({ ...form, resolution_report: e.target.value })}
                  />
                </label>
              )}

              <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  className="btn"
                  disabled={
                    busy || !hasPermission(session, "complaints.update", complaint.directorate_id)
                  }
                >
                  {tText("حفظ التحديث")}
                </button>

                {showResolutionUpload && (
                  <>
                    <input
                      ref={resolutionFileInputRef}
                      type="file"
                      multiple
                      hidden
                      onChange={(e) => {
                        handlePickResolutionFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={
                        busy ||
                        !hasPermission(session, "complaints.update", complaint.directorate_id)
                      }
                      onClick={() => resolutionFileInputRef.current?.click()}
                    >
                      <Paperclip size={15} />
                      {tText("إرفاق تقرير")}
                    </button>
                  </>
                )}
              </div>

              {resolutionFileError && (
                <div className="status error" role="alert" style={{ marginTop: 8 }}>
                  {resolutionFileError}
                </div>
              )}

              {showResolutionUpload && resolutionFiles.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                  {resolutionFiles.map((file, idx) => (
                    <span
                      className="badge"
                      key={`${file.name}-${file.size}-${idx}`}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
                      <button
                        type="button"
                        aria-label={tText("إزالة")}
                        style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }}
                        onClick={() =>
                          setResolutionFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </form>
          </section>

          <NotesPanel complaint={complaint} session={session} />

          <section className="panel">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0 }}>
                {tText("سجل التغييرات")}{" "}
                {historyItems.length > 0 && (
                  <span className="muted" style={{ fontWeight: 400 }}>
                    ({historyItems.length})
                  </span>
                )}
              </h3>
              <button
                type="button"
                className="btn secondary"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((open) => !open)}
                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                {historyOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                {historyOpen ? tText("طي") : tText("عرض")}
              </button>
            </div>

            {historyOpen && (
              <div style={{ marginTop: 12 }}>
                {history.isLoading ? (
                  <div className="skeleton" />
                ) : history.error ? (
                  <EmployeeLoadError error={history.error} retry={() => void history.refetch()} />
                ) : historyItems.length === 0 ? (
                  <p className="muted" style={{ margin: 0 }}>
                    {tText("لا توجد تغييرات مسجّلة بعد.")}
                  </p>
                ) : (
                  <>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {visibleHistory.map((event) => {
                        const ev = event as HistoryEvent & {
                          actor_name?: string | null;
                          actor_username?: string | null;
                          username?: string | null;
                        };
                        const actor = ev.actor_username || ev.username || ev.actor_name;
                        return (
                          <div className="status info" key={event.id} style={{ margin: 0 }}>
                            {event.event}
                            {actor ? ` — ${tText("بواسطة")} ${actor}` : ""} —{" "}
                            {new Date(event.created_at).toLocaleString(lang)}
                          </div>
                        );
                      })}
                    </div>
                    {historyItems.length > HISTORY_VISIBLE_LIMIT && (
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ marginTop: 10 }}
                        onClick={() => setShowAllHistory((value) => !value)}
                      >
                        {showAllHistory
                          ? tText("عرض أقل")
                          : `${tText("عرض الكل")} (${historyItems.length})`}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <CitizenPanel
            key={complaint.id}
            complaint={complaint}
            canVerify={hasPermission(session, "complaints.update", complaint.directorate_id)}
            hideOthers
          />

          <section className="panel">
            <h2>{tText("مرفقات الشكوى")}</h2>
            {complaintAttachments.length ? (
              complaintAttachments.map((file) =>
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
              )
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                {tText("لا توجد مرفقات للشكوى.")}
              </p>
            )}
          </section>

          <section className="panel">
            <h2>{tText("مرفقات الحل")}</h2>
            {resolutionAttachments.length ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {resolutionAttachments.map((file) => (
                  <div
                    key={file.id}
                    className="row"
                    style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}
                  >
                    {file.is_available === false || !file.file_url ? (
                      <span className="badge">{tText("المرفق غير متاح")}</span>
                    ) : (
                      <a className="badge" href={file.file_url} target="_blank" rel="noreferrer">
                        {file.name || tText("ملف مرفق")}
                      </a>
                    )}
                    {hasPermission(session, "complaints.update", complaint.directorate_id) && (
                      <button
                        type="button"
                        className="btn secondary"
                        title={tText("إزالة")}
                        aria-label={`${tText("إزالة")} ${file.name || ""}`}
                        disabled={busy}
                        onClick={() => void deleteResolutionAttachment(file.id, file.name)}
                        style={{
                          padding: "4px 7px",
                          minHeight: "unset",
                          color: "var(--danger, #b42318)",
                          display: "inline-flex",
                          alignItems: "center",
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                {tText("لا توجد مرفقات حل بعد.")}
              </p>
            )}
          </section>
          <OtherCitizenComplaintsPanel complaint={complaint} />
        </div>
      </div>

      {dialog === "note" && (
        <Modal title={tText("إضافة ملاحظة")} onClose={() => setDialog(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void mutate(
                () => api(`/complaints/${id}/notes`, { method: "POST", body: { note, audience } }),
                () => {
                  setNote("");
                  setDialog(null);
                },
              );
            }}
          >
            <label className="field-label">
              {tText("الملاحظة")}
              <textarea
                required
                minLength={2}
                className="field"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <label className="field-label">
              {tText("الجمهور")}
              <select
                className="field"
                value={audience}
                onChange={(e) => setAudience(e.target.value as typeof audience)}
              >
                <option value="internal">{tText("داخلية للموظفين")}</option>
                <option value="private">{tText("للمواطن صاحب الشكوى")}</option>
                <option value="public">{tText("عامة")}</option>
              </select>
            </label>
            <div className="row">
              <button className="btn" disabled={busy}>
                {tText("إضافة")}
              </button>
              <button type="button" className="btn secondary" onClick={() => setDialog(null)}>
                {tText("إلغاء")}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
