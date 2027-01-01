import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  XCircle,
} from "lucide-react";
import { api, ApiError } from "../../shared/api/client";
import type { Citizen } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { FormField as Field } from "../../shared/ui/FormField";
import { CitizenLoadError } from "./shared";

type Row = { title: string; status: string; created_at: string; tracking_code?: string };

const STATUS_META: Record<string, { label: string; color: string; bg: string; border: string }> = {
  PENDING: {
    label: "قيد الانتظار",
    color: "#b45309",
    bg: "#fef3c7",
    border: "#f59e0b",
  },
  IN_PROGRESS: {
    label: "قيد المعالجة",
    color: "#1d4ed8",
    bg: "#dbeafe",
    border: "#3b82f6",
  },
  RESOLVED: {
    label: "تمت المعالجة",
    color: "#15803d",
    bg: "#dcfce7",
    border: "#22c55e",
  },
  REJECTED: {
    label: "مرفوضة",
    color: "#b91c1c",
    bg: "#fee2e2",
    border: "#ef4444",
  },
};

function StatusIcon({ status }: { status: string }) {
  if (status === "RESOLVED") return <CheckCircle2 size={14} aria-hidden="true" />;
  if (status === "REJECTED") return <XCircle size={14} aria-hidden="true" />;
  if (status === "IN_PROGRESS") return <Clock size={14} aria-hidden="true" />;
  return <Clock size={14} aria-hidden="true" />;
}

export function AccessPage() {
  const { lang, tText } = useI18n();
  const [nationalId, setNationalId] = useState("");
  const [code, setCode] = useState("");
  const [basicRows, setBasicRows] = useState<Row[] | null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [recovery, setRecovery] = useState<{ token: string; bot_url?: string | null } | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  // Succeeds only when this browser already has full access to a record.
  const own = useQuery({
    queryKey: ["recovery-me"],
    queryFn: () => api<{ citizen: Citizen }>("/citizens/recovery/me"),
    retry: false,
  });
  const citizen = own.error ? undefined : own.data?.citizen;
  const complaints = useQuery({
    queryKey: ["my-complaints", citizen?.id, lang],
    queryFn: () => api<Row[]>(`/complaints/citizen/${citizen?.id}`, { language: lang }),
    enabled: !!citizen,
  });

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : tText("تعذر إتمام الإجراء"));
    } finally {
      setBusy(false);
    }
  }

  async function show() {
    if (!/^[0-9]{11}$/.test(nationalId)) {
      throw new Error(tText("يجب أن يتكون الرقم الوطني من 11 رقمًا."));
    }
    if (code.trim()) {
      await api("/citizens/unlock", {
        method: "POST",
        body: { national_id: nationalId, tracking_code: code.trim() },
      });
      setBasicRows(null);
      setStatusFilter("ALL");
      await own.refetch();
      return;
    }
    const rows = await api<Row[]>("/citizens/lookup", {
      method: "POST",
      body: { national_id: nationalId },
    });
    setBasicRows(rows);
    setStatusFilter("ALL");
    if (!rows.length) setMessage(tText("لا توجد شكاوى بهذا الرقم الوطني."));
  }

  function list(rows: Row[]) {
    if (!rows.length) {
      return (
        <div
          style={{
            marginTop: 14,
            padding: "24px 16px",
            borderRadius: 14,
            border: "1px dashed #cbd5e1",
            background: "#f8fafc",
            textAlign: "center",
            color: "#64748b",
          }}
        >
          <FileText size={26} style={{ marginBottom: 8, opacity: 0.6 }} aria-hidden="true" />
          <p style={{ margin: 0 }}>{tText("لا توجد شكاوى لعرضها حالياً.")}</p>
        </div>
      );
    }

    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
    const activeStatuses = Object.keys(STATUS_META).filter((key) => counts[key] > 0);
    const filtered =
      statusFilter === "ALL" ? rows : rows.filter((row) => row.status === statusFilter);
    const isRtl = lang !== "en";

    return (
      <div style={{ marginTop: 14 }}>
        {activeStatuses.length > 1 && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 14,
            }}
          >
            <button
              type="button"
              onClick={() => setStatusFilter("ALL")}
              style={{
                padding: "5px 12px",
                borderRadius: 999,
                border: `1px solid ${statusFilter === "ALL" ? "#1f4e5f" : "#dce4ec"}`,
                background: statusFilter === "ALL" ? "#1f4e5f" : "#ffffff",
                color: statusFilter === "ALL" ? "#ffffff" : "#334155",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {tText("الكل")} ({rows.length})
            </button>
            {activeStatuses.map((key) => {
              const meta = STATUS_META[key];
              const active = statusFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    padding: "5px 12px",
                    borderRadius: 999,
                    border: `1px solid ${active ? meta.border : "#dce4ec"}`,
                    background: active ? meta.bg : "#ffffff",
                    color: active ? meta.color : "#475569",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {tText(meta.label)} ({counts[key]})
                </button>
              );
            })}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {filtered.map((row, index) => {
            const meta = STATUS_META[row.status] ?? {
              label: row.status,
              color: "#475569",
              bg: "#f1f5f9",
              border: "#94a3b8",
            };
            return (
              <article
                key={row.tracking_code ?? index}
                style={{
                  border: "1px solid #e2e8f0",
                  borderInlineStart: `4px solid ${meta.border}`,
                  borderRadius: 14,
                  background: "#ffffff",
                  padding: "14px 16px",
                  boxShadow: "0 1px 3px rgba(15, 23, 42, 0.05)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <h3
                    dir="auto"
                    style={{
                      margin: 0,
                      fontSize: 16,
                      fontWeight: 700,
                      color: "#0f172a",
                      lineHeight: 1.4,
                    }}
                  >
                    {row.title}
                  </h3>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "4px 10px",
                      borderRadius: 999,
                      background: meta.bg,
                      color: meta.color,
                      fontSize: 12,
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <StatusIcon status={row.status} />
                    {tText(meta.label)}
                  </span>
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 10,
                    paddingTop: 10,
                    borderTop: "1px solid #f1f5f9",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 10,
                      fontSize: 12.5,
                      color: "#64748b",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <Calendar size={13} aria-hidden="true" />
                      {new Date(row.created_at).toLocaleDateString(lang)}
                    </span>
                    {row.tracking_code && (
                      <span
                        className="code"
                        dir="ltr"
                        style={{
                          padding: "2px 8px",
                          borderRadius: 6,
                          background: "#f1f5f9",
                          color: "#334155",
                          fontSize: 11.5,
                          fontWeight: 600,
                        }}
                      >
                        {row.tracking_code}
                      </span>
                    )}
                  </div>

                  {row.tracking_code && (
                    <Link
                      to={`/track?code=${encodeURIComponent(row.tracking_code)}`}
                      className="btn secondary"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "6px 12px",
                        fontSize: 13,
                        textDecoration: "none",
                      }}
                    >
                      <span>{tText("عرض التفاصيل")}</span>
                      {isRtl ? (
                        <ArrowLeft size={14} aria-hidden="true" />
                      ) : (
                        <ArrowRight size={14} aria-hidden="true" />
                      )}
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    );
  }

  const loadFailed = own.error instanceof ApiError && own.error.status !== 403;

  return (
    <div className="grid grid-two">
      <section className="panel">
        <h1>{tText("شكاواي")}</h1>
        <p className="muted">
          {tText(
            "أدخل رقمك الوطني لعرض شكاويك وحالاتها. لعرض التفاصيل أضف رمز متابعة أي شكوى تم التأكد من هويتها.",
          )}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void act(show);
          }}
        >
          <Field label={tText("الرقم الوطني")}>
            <input
              className="field"
              dir="ltr"
              inputMode="numeric"
              maxLength={11}
              required
              value={nationalId}
              onChange={(event) => {
                setNationalId(event.target.value.replace(/\D/g, ""));
                setBasicRows(null);
                setRecovery(null);
                setStatusFilter("ALL");
              }}
            />
          </Field>
          <Field label={tText("رمز المتابعة (اختياري)")}>
            <input
              className="field code"
              dir="ltr"
              autoComplete="off"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <button
            className={`btn btn-progress${busy ? " is-busy" : ""}`}
            disabled={busy}
            style={{ marginTop: 12 }}
          >
            {tText("عرض")}
          </button>
        </form>
        {message && (
          <div className="status info" role="status">
            {message}
          </div>
        )}
        {!citizen && basicRows && <div className="content-reveal">{list(basicRows)}</div>}
        {loadFailed && (
          <CitizenLoadError message={own.error!.message} onRetry={() => void own.refetch()} />
        )}
        {citizen && (
          <>
            <h2 style={{ marginTop: 24 }}>{tText("كل شكاويك")}</h2>
            {complaints.isLoading && <div className="skeleton" />}
            {complaints.error && (
              <CitizenLoadError
                message={complaints.error.message}
                onRetry={() => void complaints.refetch()}
              />
            )}
            {complaints.data && <div className="content-reveal">{list(complaints.data)}</div>}
          </>
        )}
      </section>

      <section className="panel">
        <h2>{tText("تيليغرام (اختياري)")}</h2>
        {citizen ? (
          linkUrl ? (
            <a className="btn" href={linkUrl} target="_blank" rel="noreferrer">
              {tText("فتح في تيليغرام للتأكيد")}
            </a>
          ) : (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const result = await api<{ bot_url?: string | null; token: string }>(
                    "/citizens/recovery/telegram/link",
                    { method: "POST" },
                  );
                  if (result.bot_url) setLinkUrl(result.bot_url);
                  else setMessage(`/link ${result.token}`);
                })
              }
            >
              {tText("ربط حسابي بتيليغرام")}
            </button>
          )
        ) : (
          <>
            <p className="muted">
              {tText("إذا كان حسابك مربوطًا بتيليغرام، اكتب رقمك الوطني ثم ادخل من خلال البوت.")}
            </p>
            {!recovery ? (
              <button
                type="button"
                className="btn secondary"
                disabled={busy || nationalId.length !== 11}
                onClick={() =>
                  void act(async () => {
                    setRecovery(
                      await api<{ token: string; bot_url?: string | null }>(
                        "/citizens/recovery/telegram/start",
                        { method: "POST", body: { national_id: nationalId, consent: true } },
                      ),
                    );
                  })
                }
              >
                {tText("الدخول عبر تيليغرام")}
              </button>
            ) : (
              <div className="status info">
                {recovery.bot_url ? (
                  <a className="btn" href={recovery.bot_url} target="_blank" rel="noreferrer">
                    {tText("١. افتح البوت ووافق")}
                  </a>
                ) : (
                  <p className="code" dir="ltr">
                    /recover {recovery.token}
                  </p>
                )}
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api("/citizens/recovery/telegram/finish", {
                        method: "POST",
                        body: { token: recovery.token },
                      });
                      setRecovery(null);
                      await own.refetch();
                    })
                  }
                >
                  {tText("٢. أكملت الموافقة")}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
