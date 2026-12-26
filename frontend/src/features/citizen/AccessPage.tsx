import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../../shared/api/client";
import type { Citizen } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { FormField as Field } from "../../shared/ui/FormField";
import { CitizenLoadError } from "./shared";

type Row = { title: string; status: string; created_at: string; tracking_code?: string };

const STATUS_LABELS: Record<string, string> = {
  PENDING: "قيد الانتظار",
  IN_PROGRESS: "قيد المعالجة",
  RESOLVED: "تمت المعالجة",
  REJECTED: "مرفوضة",
};

export function AccessPage() {
  const { lang, tText } = useI18n();
  const [nationalId, setNationalId] = useState("");
  const [code, setCode] = useState("");
  const [basicRows, setBasicRows] = useState<Row[] | null>(null);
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
      await own.refetch();
      return;
    }
    const rows = await api<Row[]>("/citizens/lookup", {
      method: "POST",
      body: { national_id: nationalId },
    });
    setBasicRows(rows);
    if (!rows.length) setMessage(tText("لا توجد شكاوى بهذا الرقم الوطني."));
  }

  function list(rows: Row[]) {
    return (
      <ul>
        {rows.map((row, index) => (
          <li key={row.tracking_code ?? index} style={{ marginBottom: 12 }}>
            <b dir="auto">{row.title}</b>
            <div className="muted">
              {tText(STATUS_LABELS[row.status] ?? row.status)} ·{" "}
              {new Date(row.created_at).toLocaleDateString(lang)}
            </div>
            {row.tracking_code && (
              <Link to={`/track?code=${encodeURIComponent(row.tracking_code)}`}>
                {tText("عرض التفاصيل")}
              </Link>
            )}
          </li>
        ))}
      </ul>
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
          <button className="btn" disabled={busy}>
            {tText("عرض")}
          </button>
        </form>
        {message && (
          <div className="status info" role="status">
            {message}
          </div>
        )}
        {!citizen && basicRows && list(basicRows)}
        {loadFailed && (
          <CitizenLoadError message={own.error!.message} onRetry={() => void own.refetch()} />
        )}
        {citizen && (
          <>
            <h2>{tText("كل شكاويك")}</h2>
            {complaints.isLoading && <div className="skeleton" />}
            {complaints.error && (
              <CitizenLoadError
                message={complaints.error.message}
                onRetry={() => void complaints.refetch()}
              />
            )}
            {complaints.data && list(complaints.data)}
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
