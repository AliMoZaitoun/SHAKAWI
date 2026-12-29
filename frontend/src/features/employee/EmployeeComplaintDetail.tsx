import { useState, useMemo } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";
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
import { CitizenPanel } from "./CitizenPanel";
import { EmployeeLoadError } from "./EmployeeLoadError";
import { StaffGate } from "./StaffGate";
import { STATUS_COLORS } from "./ComplaintFilters";
import { complaintStatusLabel, hasGlobalPermission, hasPermission } from "./permissions";
import { ComplaintPrintPreview } from "./complaint-print/ComplaintPrintPreview";

const STATUSES = ["PENDING", "IN_PROGRESS", "RESOLVED", "REJECTED"];
const PRIORITIES: [string, string][] = [
  ["LOW", "منخفضة"],
  ["MEDIUM", "متوسطة"],
  ["HIGH", "عالية"],
  ["URGENT", "عاجلة"],
];
const TICKS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const HISTORY_VISIBLE_LIMIT = 5;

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
  const complaintQuery = useQuery({
    queryKey: ["employee-complaint", id],
    queryFn: () => api<Complaint>(`/complaints/${id}`),
    enabled: !!id,
    retry: false,
  });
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
  // The resolution fields only matter once the complaint is resolved (100%).
  const showResolution = status === "RESOLVED" || progress === 100;

  const visibleHistory = showAllHistory
    ? historyItems
    : historyItems.slice(0, HISTORY_VISIBLE_LIMIT);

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
        {/* <button
          type="button"
          className="btn secondary"
          onClick={() =>
            void downloadFile(`/complaints/${id}/download.pdf`, `complaint-${id}.pdf`).catch(
              (error: unknown) =>
                setMessage(error instanceof Error ? error.message : "تعذر تنزيل الملف"),
            )
          }
        >
          <Download size={15} /> تنزيل الشكوى PDF
        </button> */}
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
              <span className="code">{complaint.tracking_code}</span>
            </div>
            <h1>{complaint.title}</h1>
            <p className="muted">{complaint.details}</p>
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
                  () =>
                    api(`/complaints/${id}/status?new_status=${status}`, {
                      method: "PATCH",
                      body: {
                        progress,
                        priority,
                        resolution_report: showResolution
                          ? (form.resolution_report ?? complaint.resolution_report)
                          : complaint.resolution_report,
                        reason: form.reason,
                      },
                    }),
                  () =>
                    setForm({
                      status: null,
                      progress: null,
                      priority: null,
                      resolution_report: null,
                      reason: "",
                    }),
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
               {/* <label className="field-label">
                سبب التغيير (اختياري)
                <input
                  className="field"
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                />
              </label> */}
              <button
                className="btn"
                disabled={
                  busy || !hasPermission(session, "complaints.update", complaint.directorate_id)
                }
              >
                {tText("حفظ التحديث")}
              </button>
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
                      {visibleHistory.map((event) => (
                        <div className="status info" key={event.id} style={{ margin: 0 }}>
                          {event.event} — {new Date(event.created_at).toLocaleString(lang)}
                        </div>
                      ))}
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
          />

          <section className="panel">
            <h2>{tText("مرفقات الشكوى")}</h2>
            {complaint.attachments?.map((file) =>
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
          </section>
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
      
       {/* {dialog === "transfer" && (
        <Modal title="نقل الشكوى" onClose={() => setDialog(null)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void mutate(
                () =>
                  api(`/complaints/${id}/transfer`, {
                    method: "POST",
                    body: {
                      directorate_id: Number(transferId),
                      complaint_type_id: Number(transferTypeId),
                      reason: transferReason,
                    },
                  }),
                () => {
                  setTransferReason("");
                  setTransferTypeId("");
                  setDialog(null);
                },
              );
            }}
          >
            <label className="field-label">
              الهيئة الجديدة
              <select
                className="field"
                required
                value={transferId}
                onChange={(e) => {
                  setTransferId(e.target.value);
                  setTransferTypeId("");
                }}
              >
                <option value="">اختر الهيئة</option>
                {directorates.data?.map((directorate) => (
                  <option key={directorate.id} value={directorate.id}>
                    {directorate.hierarchy_path ?? directorate.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              نوع الشكوى لدى الهيئة الجديدة
              <select
                className="field"
                required
                value={transferTypeId}
                disabled={!transferId || transferTypes.isLoading || !!transferTypes.error}
                onChange={(event) => setTransferTypeId(event.target.value)}
              >
                <option value="">اختر نوع الشكوى</option>
                {transferTypes.data?.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              سبب النقل
              <textarea
                required
                minLength={5}
                className="field"
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
              />
            </label>
            <div className="row">
              <button
                className="btn"
                disabled={
                  busy ||
                  !transferTypeId ||
                  !hasPermission(session, "complaints.transfer", Number(transferId) || undefined)
                }
              >
                نقل
              </button>
              <button type="button" className="btn secondary" onClick={() => setDialog(null)}>
                إلغاء
              </button>
            </div>
          </form>
        </Modal>
      )} */}
    </>
  );
}
