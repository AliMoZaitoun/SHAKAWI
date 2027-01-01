import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, authenticatedFetch } from "../../shared/api/client";
import type { Complaint } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { complaintStatusLabel } from "./permissions";
import { useConfirm } from "@/shared/ui/ConfirmDialog";
import { STATUS_COLORS } from "./ComplaintFilters";
import { ArrowLeft, ArrowRight, Calendar, ChevronDown, ChevronUp } from "lucide-react";

type Applicant = { first_name: string; last_name: string; phone: string; national_id: string };
type StaffComplaint = Complaint & {
  identity_file_url?: string | null;
  identity_verified_at?: string | null;
};

const VISIBLE_LIMIT = 5;

const applicantOf = (complaint: Complaint) =>
  (complaint as unknown as { citizen?: Applicant | null }).citizen;

/** The ID photo needs the staff token, so it can't be a plain <img src>. */
function IdentityPhoto({ url }: { url: string }) {
  const { tText } = useI18n();
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;
    setSrc("");
    setFailed(false);
    authenticatedFetch(url.replace(/^\/api\/v1/, ""))
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (failed) return <p className="status error">{tText("تعذر عرض صورة الهوية.")}</p>;
  if (!src) return <div className="skeleton" />;
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt={tText("صورة الهوية")} style={{ maxWidth: "100%", borderRadius: 8 }} />
    </a>
  );
}

export function CitizenPanel({
  complaint,
  canVerify,
  hideOthers = false,
}: {
  complaint: Complaint;
  canVerify: boolean;
  hideOthers?: boolean;
}) {
  const { lang, tText } = useI18n();
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { confirm } = useConfirm();
  const { identity_file_url: photo, identity_verified_at: verifiedAt } =
    complaint as StaffComplaint;
  const applicant = applicantOf(complaint);

  if (!applicant) return null;

  async function verify() {
    const ok = await confirm({
      title: lang === "en" ? "Verify identity" : "تأكيد الهوية",
      message: tText("هل الاسم والرقم الوطني على الصورة مطابقان؟"),
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await api(`/complaints/${complaint.id}/verify-identity`, { method: "POST" });
      await cache.invalidateQueries({ queryKey: ["employee-complaint", String(complaint.id)] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText("تعذر حفظ التغيير"));
    } finally {
      setBusy(false);
    }
  }
  const rows: [string, string][] = [
    ["الاسم", `${applicant.first_name} ${applicant.last_name}`],
    ["الرقم الوطني", applicant.national_id],
    ["رقم الهاتف", applicant.phone],
  ];

  return (
    <>
      <section className="panel">
        <h2>{tText("مقدم الشكوى")}</h2>
        {rows.map(([label, value]) => (
          <p key={label}>
            <span className="muted">{tText(label)}: </span>
            <b dir="auto">{value}</b>
          </p>
        ))}

        {photo ? (
          <IdentityPhoto url={photo} />
        ) : (
          <p className="status info">{tText("لا توجد صورة هوية مرفقة بهذه الشكوى.")}</p>
        )}

        {verifiedAt ? (
          <p className="status success">
            {tText("تم تأكيد الهوية")} — {new Date(verifiedAt).toLocaleString(lang)}
          </p>
        ) : (
          photo &&
          canVerify && (
            <button type="button" className="btn" disabled={busy} onClick={() => void verify()}>
              {tText("تأكدت من الهوية")}
            </button>
          )
        )}
        {error && (
          <p className="status error" role="alert">
            {error}
          </p>
        )}
      </section>

      {!hideOthers && <OtherCitizenComplaintsPanel complaint={complaint} />}
    </>
  );
}

export function OtherCitizenComplaintsPanel({ complaint }: { complaint: Complaint }) {
  const { lang, tText } = useI18n();
  const [othersOpen, setOthersOpen] = useState(true);
  const [showAllOthers, setShowAllOthers] = useState(false);
  const applicant = applicantOf(complaint);

  // Limited by the server to the complaints this employee is allowed to see.
  const all = useQuery({
    queryKey: ["employee-complaints", "all"],
    queryFn: () => api<Complaint[]>("/complaints/"),
    retry: false,
  });

  if (!applicant) return null;
  const others = (all.data ?? []).filter(
    (item) => item.id !== complaint.id && applicantOf(item)?.national_id === applicant.national_id,
  );
  if (!others.length) return null;
  const visibleOthers = showAllOthers ? others : others.slice(0, VISIBLE_LIMIT);
  const isRtl = lang !== "en";

  return (
    <section className="panel">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>
          {tText("شكاوى أخرى لنفس المواطن")}{" "}
          <span className="muted" style={{ fontWeight: 400 }}>
            ({others.length})
          </span>
        </h3>
        <button
          type="button"
          className="btn secondary"
          aria-expanded={othersOpen}
          onClick={() => setOthersOpen((open) => !open)}
          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
        >
          {othersOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {othersOpen ? tText("طي") : tText("عرض")}
        </button>
      </div>

      {othersOpen && (
        <div style={{ marginTop: 10 }}>
          {visibleOthers.map((item, idx) => {
            const accent = STATUS_COLORS[item.status] ?? "#475569";
            return (
              <Link
                key={item.id}
                to={`/employee/complaints/${item.id}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 4px",
                  borderBottom: idx < visibleOthers.length - 1 ? "1px solid #eef2f6" : "none",
                  textDecoration: "none",
                  color: "inherit",
                }}
              >
                <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                  <strong
                    dir="auto"
                    style={{
                      fontSize: 14,
                      color: "#0f172a",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {item.title}
                  </strong>
                  <span
                    style={{
                      fontSize: 12,
                      color: "#64748b",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    {item.created_at && (
                      <span>{new Date(item.created_at).toLocaleDateString(lang)}</span>
                    )}
                    {item.tracking_code && (
                      <>
                        <span>·</span>
                        <span className="code" dir="ltr" style={{ fontSize: 11 }}>
                          {item.tracking_code}
                        </span>
                      </>
                    )}
                  </span>
                </div>

                <span
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}
                >
                  <span
                    className="badge"
                    style={{
                      background: accent,
                      color: "#fff",
                      fontSize: 11,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {complaintStatusLabel(item.status, lang)}
                  </span>
                  {isRtl ? (
                    <ArrowLeft size={14} style={{ color: "#94a3b8" }} aria-hidden="true" />
                  ) : (
                    <ArrowRight size={14} style={{ color: "#94a3b8" }} aria-hidden="true" />
                  )}
                </span>
              </Link>
            );
          })}

          {others.length > VISIBLE_LIMIT && (
            <button
              type="button"
              className="btn secondary"
              style={{ marginTop: 4, alignSelf: "flex-start" }}
              onClick={() => setShowAllOthers((value) => !value)}
            >
              {showAllOthers ? tText("عرض أقل") : `${tText("عرض الكل")} (${others.length})`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
