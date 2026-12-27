import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, RefreshCw, Send } from "lucide-react";
import { api } from "../../shared/api/client";
import { useI18n } from "../../shared/i18n/I18n";
import { StaffGate } from "./StaffGate";
import { useSession } from "../../shared/api/hooks";
import type { Complaint, EvidenceRequest, SessionEmployee } from "../../shared/api/types";

type Props = { complaint: Complaint; session?: SessionEmployee };

function allowed(session: SessionEmployee | undefined, permission: string, directorateId: number) {
  const scope = session?.permissions?.[permission];
  return Boolean(
    scope && (scope.directorate_ids === null || scope.directorate_ids.includes(directorateId)),
  );
}

export function EvidenceDesk({ complaint, session }: Props) {
  const { tText } = useI18n();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const submissionKey = useRef(crypto.randomUUID());
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const canRead = allowed(session, "evidence.read", complaint.directorate_id);
  const canRequest = allowed(session, "evidence.request", complaint.directorate_id);
  const canRetry = allowed(session, "notifications.retry", complaint.directorate_id);
  const requests = useQuery({
    queryKey: ["evidence", complaint.id],
    queryFn: () => api<EvidenceRequest[]>(`/complaints/${complaint.id}/evidence`),
    enabled: canRead,
    retry: false,
  });

  async function createRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setBusyId(-1);
    try {
      const result = await api<{
        request: EvidenceRequest;
        notification: { status: string; message: string };
      }>(`/complaints/${complaint.id}/evidence`, {
        method: "POST",
        body: { prompt, submission_key: submissionKey.current },
      });
      setPrompt("");
      submissionKey.current = crypto.randomUUID();
      setNotice(`${result.notification.status}: ${result.notification.message}`);
      await queryClient.invalidateQueries({ queryKey: ["evidence", complaint.id] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذر إنشاء الطلب.");
    } finally {
      setBusyId(null);
    }
  }

  async function retry(requestId: number) {
    setBusyId(requestId);
    setNotice("");
    try {
      const result = await api<{ status: string; message: string }>(
        `/complaints/${complaint.id}/evidence/${requestId}/retry`,
        { method: "POST", body: {} },
      );
      setNotice(`${result.status}: ${result.message}`);
      await queryClient.invalidateQueries({ queryKey: ["evidence", complaint.id] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذرت إعادة المحاولة.");
    } finally {
      setBusyId(null);
    }
  }

  if (!canRead && !canRequest) {
    return <p className="muted">لا تتوفر صلاحية إدارة الأدلة ضمن نطاق هذه المديرية.</p>;
  }

  const requestCount = requests.data?.length ?? 0;

  return (
    <section
      aria-labelledby="evidence-title"
      style={{ display: "flex", flexDirection: "column", gap: 20 }}
    >
      {canRequest && (
        <div
          className="panel"
          style={{
            margin: 0,
            padding: 20,
            border: "1px solid rgba(100, 116, 139, 0.18)",
            boxShadow: "none",
          }}
        >
          <h2 id="evidence-title" style={{ marginTop: 0, marginBottom: 6 }}>
            طلبات استكمال الأدلة
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
            اكتب بوضوح المعلومات أو الملفات المطلوبة من المواطن لاستكمال معالجة الشكوى.
          </p>
          <form
            onSubmit={(event) => void createRequest(event)}
            style={{ display: "flex", flexDirection: "column", gap: 10 }}
          >
            <label className="field-label" style={{ margin: 0 }}>
              المطلوب من المواطن
              <textarea
                className="field"
                rows={4}
                required
                minLength={1}
                maxLength={4000}
                value={prompt}
                placeholder="مثال: يرجى إرفاق صورة واضحة للفاتورة أو الموقع..."
                onChange={(event) => setPrompt(event.target.value)}
                style={{ width: "100%", resize: "vertical", marginTop: 6 }}
              />
            </label>
            <div
              className="row"
              style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}
            >
              <small className="muted" dir="ltr">
                {prompt.length} / 4000
              </small>
              <button
                className="btn"
                disabled={busyId !== null}
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <Send size={15} />
                {busyId === -1 ? "جارٍ الإرسال…" : "إرسال طلب استكمال"}
              </button>
            </div>
          </form>
        </div>
      )}

      {notice && (
        <div className="status info" role="status" style={{ margin: 0 }}>
          {notice}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>
            الطلبات المرسلة{" "}
            {requestCount > 0 && (
              <span className="muted" style={{ fontWeight: 400 }}>
                ({requestCount})
              </span>
            )}
          </h3>
        </div>

        {requests.isLoading && <div className="skeleton" aria-label="تحميل طلبات الأدلة" />}
        {requests.error && (
          <div className="status error" role="alert" style={{ margin: 0 }}>
            تعذر تحميل الطلبات.{" "}
            <button className="btn secondary" onClick={() => void requests.refetch()}>
              إعادة المحاولة
            </button>
          </div>
        )}
        {requests.data?.length === 0 && (
          <div className="empty" style={{ padding: "32px 16px" }}>
            لا توجد طلبات أدلة مرسلة بعد.
          </div>
        )}

        {requests.data?.map((request) => (
          <article
            className="status info"
            key={request.id}
            style={{
              margin: 0,
              padding: 16,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{request.prompt}</p>
            <div className="row" style={{ flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <span className="badge">{request.status}</span>
              <span className="badge">{request.notification_status ?? "not_requested"}</span>
              {request.notification_status !== "sent" &&
                canRetry &&
                request.status === "pending" && (
                  <button
                    className="btn secondary"
                    disabled={busyId === request.id}
                    onClick={() => void retry(request.id)}
                    style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                  >
                    <RefreshCw size={14} />
                    إعادة محاولة الإشعار
                  </button>
                )}
            </div>
            {request.notification_error && (
              <p className="muted" style={{ margin: 0 }}>
                {request.notification_error}
              </p>
            )}

            {request.replies.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
                {request.replies.map((reply) => (
                  <div
                    className="panel"
                    key={reply.id}
                    style={{ margin: 0, padding: 14, boxShadow: "none" }}
                  >
                    <p style={{ margin: "0 0 6px", whiteSpace: "pre-wrap" }}>{reply.text}</p>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {new Date(reply.created_at).toLocaleString("ar")}
                    </span>
                    {reply.attachments.length > 0 && (
                      <div className="row" style={{ marginTop: 8, flexWrap: "wrap", gap: 8 }}>
                        {reply.attachments.map((file) =>
                          file.is_available === false || !file.file_url ? (
                            <span className="badge" key={file.id}>
                              {tText("حُذف المحتوى وفق سياسة الاحتفاظ")}
                            </span>
                          ) : (
                            <a
                              className="badge"
                              key={file.id}
                              href={file.file_url}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {file.name ?? tText("فتح ملف مرفق")}
                            </a>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function ComplaintToolsPage() {
  const { id = "" } = useParams();
  const session = useSession();
  const complaint = useQuery({
    queryKey: ["employee-complaint", id],
    queryFn: () => api<Complaint>(`/complaints/${id}`),
    enabled: Boolean(id),
    retry: false,
  });
  return (
    <StaffGate>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, width: "100%" }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <Link
            className="btn secondary"
            to={`/employee/complaints/${id}`}
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <ArrowRight size={15} />
            العودة إلى معالجة الشكوى
          </Link>
        </div>

        {complaint.isLoading && <div className="skeleton" />}
        {complaint.error && (
          <div className="status error" role="alert">
            تعذر تحميل الشكوى.{" "}
            <button className="btn secondary" onClick={() => void complaint.refetch()}>
              إعادة المحاولة
            </button>
          </div>
        )}
        {complaint.data && (
          <div className="panel" style={{ width: "100%", padding: 24 }}>
            <div
              className="row"
              style={{
                justifyContent: "space-between",
                alignItems: "start",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 20,
              }}
            >
              <div>
                <div className="eyebrow">COMPLAINT TOOLS</div>
                <h1 style={{ margin: "4px 0 0" }}>{complaint.data.title}</h1>
              </div>
              {complaint.data.tracking_code && (
                <span className="badge code" dir="ltr">
                  {complaint.data.tracking_code}
                </span>
              )}
            </div>
            <EvidenceDesk complaint={complaint.data} session={session.data} />
          </div>
        )}
      </div>
    </StaffGate>
  );
}
