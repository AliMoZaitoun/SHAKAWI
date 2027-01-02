import { useEffect, useRef, useState } from "react";
import { setBrandAuthority } from "../../shared/branding/Branding";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Clipboard, Loader2, Upload } from "lucide-react";
import { api, upload } from "../../shared/api/client";
import { useDirectorates, useResource } from "../../shared/api/hooks";
import { prepareUploadFile } from "../../shared/files/compressFile";
import type {
  Citizen,
  Complaint,
  ComplaintInput,
  ComplaintType,
  PublicAuthority,
} from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { formatDuration } from "../../shared/formatDuration";
import { FormField as Field } from "../../shared/ui/FormField";
import { UiText } from "../../shared/i18n/UiText";
import { CitizenLoadError } from "./shared";
import { useConfirm } from "@/shared/ui/ConfirmDialog";
import { FileText, Film, Image as ImageIcon, Mic } from "lucide-react";

const CITIZEN_SESSION_KEY = "shakwa_citizen_profile";

type UploadLimits = {
  image?: number;
  audio?: number;
  video?: number;
  document?: number;
};

function getFileCategory(file: File): keyof UploadLimits {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("video/")) return "video";
  return "document";
}

function getFileLimitBytes(file: File, limits?: UploadLimits | null): number | null {
  if (!limits) return null;
  const value = limits[getFileCategory(file)];
  return typeof value === "number" && value > 0 ? value : null;
}

function formatSize(bytes: number) {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${Number(mb.toFixed(2))} MB` : `${Math.round(bytes / 1024)} KB`;
}

function loadSavedCitizen() {
  try {
    const raw = window.sessionStorage.getItem(CITIZEN_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<{
      first_name: string;
      last_name: string;
      phone: string;
      national_id: string;
    }>;
    return {
      first_name: typeof parsed.first_name === "string" ? parsed.first_name : "",
      last_name: typeof parsed.last_name === "string" ? parsed.last_name : "",
      phone: typeof parsed.phone === "string" ? parsed.phone : "",
      national_id: typeof parsed.national_id === "string" ? parsed.national_id : "",
    };
  } catch {
    return null;
  }
}

function saveCitizenToSession(data: {
  first_name: string;
  last_name: string;
  phone: string;
  national_id: string;
}) {
  try {
    window.sessionStorage.setItem(CITIZEN_SESSION_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function NewComplaintPage() {
  const { lang, tText } = useI18n();
  const [searchParams] = useSearchParams();
  const authorityScopeId = searchParams.get("authority_id");
  const scopedAuthority = useResource<PublicAuthority>(
    authorityScopeId
      ? `/complaints/public/authorities/${encodeURIComponent(authorityScopeId)}`
      : "/complaints/public/authorities/0",
    lang,
    !!authorityScopeId,
  );
  const directorates = useDirectorates(lang, authorityScopeId ?? undefined);
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(() => {
    const saved = loadSavedCitizen();
    return {
      first_name: saved?.first_name ?? "",
      last_name: saved?.last_name ?? "",
      phone: saved?.phone ?? "",
      national_id: saved?.national_id ?? "",
      title: "",
      details: "",
      address: "",
      latitude: null as number | null,
      longitude: null as number | null,
      complaint_type_id: "",
      directorate_id: "",
      is_public: false,
    };
  });
  const { confirm, alert } = useConfirm();
  const complaintTypes = useResource<ComplaintType[]>(
    form.directorate_id
      ? `/complaint-types?directorate_id=${form.directorate_id}`
      : "/complaint-types?directorate_id=0",
    lang,
    !!form.directorate_id,
  );
  const uploadLimitsQuery = useResource<{
    directorate_id: number;
    upload_limits: UploadLimits;
  }>(
    form.directorate_id
      ? `/public/upload-limits/${form.directorate_id}`
      : "/public/upload-limits/0",
    lang,
    !!form.directorate_id,
  );
  const uploadLimits = uploadLimitsQuery.data?.upload_limits ?? null;

  const [idPhoto, setIdPhoto] = useState<File | null>(null);
  const [idPhotoUploaded, setIdPhotoUploaded] = useState(false);
  const idPhotoInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [attachmentError, setAttachmentError] = useState("");
  const [citizenId, setCitizenId] = useState<number | null>(null);
  const [complaint, setComplaint] = useState<Complaint | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyStage, setBusyStage] = useState("");
  const [codeSaved, setCodeSaved] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [locBusy, setLocBusy] = useState(false);

  function pickGpsLocation() {
    if (!navigator.geolocation) {
      setError(tText("المتصفح لا يدعم تحديد الموقع."));
      return;
    }
    setLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((prev) => ({
          ...prev,
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        }));
        setLocBusy(false);
      },
      () => {
        setError(tText("تعذر الحصول على الموقع. يرجى السماح بالوصول أو كتابة العنوان يدوياً."));
        setLocBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  const clearFieldError = (name: string) => {
    setFieldErrors((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  };

  function showErrorDialog(
    message: string,
    title?: string,
    variant: "warning" | "danger" = "warning",
  ) {
    void alert({
      variant,
      title:
        title ??
        (lang === "en"
          ? variant === "danger"
            ? "Request failed"
            : "Please check your input"
          : variant === "danger"
            ? "تعذر إكمال الطلب"
            : "يرجى مراجعة البيانات"),
      message,
    });
  }

  const set = (name: keyof typeof form, value: string | boolean) => {
    setForm((previous) => ({ ...previous, [name]: value }));
    clearFieldError(name);
  };

  async function addFiles(selectedList: FileList | null) {
    if (!selectedList || selectedList.length === 0) return;
    setAttachmentError("");

    const incoming = Array.from(selectedList);
    const valid: File[] = [];
    const rejected: string[] = [];

    for (const rawFile of incoming) {
      const limit = getFileLimitBytes(rawFile, uploadLimits);
      const file = await prepareUploadFile(rawFile, {
        maxDimension: 1400,
        quality: 0.8,
        targetMaxBytes: limit ?? undefined,
      });
      if (limit !== null && file.size > limit) {
        rejected.push(
          `${file.name} (${formatSize(file.size)} / ${lang === "en" ? "max" : "المسموح"} ${formatSize(limit)})`,
        );
      } else {
        valid.push(file);
      }
    }

    if (rejected.length > 0) {
      const msg =
        lang === "en"
          ? `These files exceed the allowed size for this authority: ${rejected.join(", ")}`
          : `الملفات التالية تتجاوز الحجم المسموح لهذه الهيئة: ${rejected.join("، ")}`;
      setAttachmentError(msg);
      showErrorDialog(msg, lang === "en" ? "File too large" : "حجم الملف أكبر من المسموح");
    }

    if (valid.length > 0) {
      setFiles((previous) => {
        const existingKeys = new Set(previous.map((f) => `${f.name}-${f.size}-${f.lastModified}`));
        const uniqueIncoming = valid.filter(
          (f) => !existingKeys.has(`${f.name}-${f.size}-${f.lastModified}`),
        );
        return [...previous, ...uniqueIncoming];
      });
    }
  }

  async function startNewComplaint() {
    if (!codeSaved) {
      const ok = await confirm({
        variant: "warning",
        title: lang === "en" ? "Did you save your tracking code?" : "هل حفظت رمز المتابعة؟",
        message: tText(
          "هل أنت متأكد من حفظ رمز المتابعة؟ بعد الانتقال لن يظهر الرمز هنا مرة أخرى.",
        ),
        confirmText: lang === "en" ? "Yes, start new" : "نعم، ابدأ شكوى جديدة",
        cancelText: lang === "en" ? "Stay here" : "العودة لحفظ الرمز",
      });
      if (!ok) return;
    }
    setComplaint(null);
    setCreatedId(null);
    setFiles([]);
    setAttachmentError("");
    setIdPhoto(null);
    setIdPhotoUploaded(false);
    setCitizenId(null);
    setError("");
    setFieldErrors({});
    setCodeSaved(false);
    setForm((previous) => ({
      ...previous,
      title: "",
      details: "",
      complaint_type_id: "",
      is_public: true,
    }));
    setStep(1);
  }

  function validateStep1() {
    const nextErrors: Record<string, string> = {};
    const first = form.first_name.trim();
    const last = form.last_name.trim();

    if (first.length < 2 || first.length > 50 || /[0-9٠-٩]/.test(first)) {
      nextErrors.first_name = tText("الاسم الأول يجب أن يكون بين 2 و50 حرفًا وبدون أرقام.");
    }
    if (last.length < 2 || last.length > 50 || /[0-9٠-٩]/.test(last)) {
      nextErrors.last_name = tText("اسم العائلة يجب أن يكون بين 2 و50 حرفًا وبدون أرقام.");
    }
    if (!/^09[0-9]{8}$/.test(form.phone)) {
      nextErrors.phone = tText("يجب أن يتكون رقم الهاتف من 10 أرقام ويبدأ بـ 09.");
    }
    if (!/^[0-9]{11}$/.test(form.national_id)) {
      nextErrors.national_id = tText("يجب أن يتكون الرقم الوطني من 11 رقمًا.");
    }
    if (!idPhoto && !idPhotoUploaded) {
      nextErrors.id_photo = tText("صورة الهوية مطلوبة.");
    } else if (idPhoto && uploadLimits?.image && idPhoto.size > uploadLimits.image) {
      nextErrors.id_photo =
        lang === "en"
          ? `ID image (${formatSize(idPhoto.size)}) exceeds the allowed limit (${formatSize(uploadLimits.image)}).`
          : `حجم صورة الهوية (${formatSize(idPhoto.size)}) يتجاوز الحد المسموح (${formatSize(uploadLimits.image)}).`;
    }
    return nextErrors;
  }

  function validateStep2() {
    const nextErrors: Record<string, string> = {};
    const title = form.title.trim();
    const details = form.details.trim();

    if (title.length < 5) {
      nextErrors.title = tText("عنوان الشكوى يجب أن يكون 5 محارف على الأقل.");
    }
    if (!form.directorate_id) {
      nextErrors.directorate_id = tText("يرجى اختيار الجهة.");
    }
    if (!form.complaint_type_id) {
      nextErrors.complaint_type_id = tText("يرجى اختيار نوع الشكوى.");
    }
    if (details.length < 10) {
      nextErrors.details = tText("التفاصيل يجب أن تكون 10 محارف على الأقل.");
    }
    return nextErrors;
  }

  useEffect(() => {
    if (step !== 1 || !idPhotoInputRef.current) return;
    const dt = new DataTransfer();
    if (idPhoto) dt.items.add(idPhoto);
    idPhotoInputRef.current.files = dt.files;
  }, [step, idPhoto]);

  // اختيار الجهة تلقائيًا إذا لم تتوفر سوى هيئة/مديرية واحدة
  useEffect(() => {
    const list = directorates.data;
    if (!list || list.length !== 1) return;
    const onlyId = String(list[0].id);
    setForm((previous) =>
      previous.directorate_id === onlyId
        ? previous
        : { ...previous, directorate_id: onlyId, complaint_type_id: "" },
    );
    clearFieldError("directorate_id");
    setBrandAuthority(onlyId);
  }, [directorates.data]);

  function downloadTrackingCode(code: string) {
    const url = URL.createObjectURL(new Blob([`${code}\n`], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${code}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function friendlyUploadError(cause: unknown, fileName: string, lang: string) {
    const raw = cause instanceof Error ? cause.message : "";
    const lower = raw.toLowerCase();

    if (
      lower.includes("large") ||
      lower.includes("exceed") ||
      lower.includes("limit") ||
      lower.includes("size") ||
      lower.includes("413")
    ) {
      return lang === "en"
        ? `The file "${fileName}" exceeds the maximum allowed size. Remove or compress it, then retry.`
        : `حجم الملف «${fileName}» أكبر من الحد المسموح. يرجى إزالته أو تقليل حجمه ثم إعادة المحاولة.`;
    }

    if (
      lower.includes("type") ||
      lower.includes("mime") ||
      lower.includes("format") ||
      lower.includes("unsupported") ||
      lower.includes("not allowed")
    ) {
      return lang === "en"
        ? `The file format of "${fileName}" is not supported.`
        : `صيغة الملف «${fileName}» غير مدعومة.`;
    }

    return (
      raw || (lang === "en" ? `Could not upload "${fileName}".` : `تعذر رفع الملف «${fileName}».`)
    );
  }

  useEffect(() => {
    if (!authorityScopeId) {
      setBrandAuthority("");
      return;
    }
    const authorityId = scopedAuthority.data?.id;
    setForm((previous) => ({
      ...previous,
      directorate_id: authorityId != null ? String(authorityId) : previous.directorate_id,
      complaint_type_id: "",
    }));
    setBrandAuthority(authorityScopeId);
  }, [authorityScopeId, scopedAuthority.data?.id]);

  async function send() {
    const step1Errors = validateStep1();
    if (Object.keys(step1Errors).length > 0) {
      setFieldErrors(step1Errors);
      const summary = tText("يرجى تصحيح بيانات المواطن قبل الإرسال.");
      setError(summary);
      setStep(1);
      showErrorDialog(Object.values(step1Errors).join("\n"), summary);
      return;
    }

    const step2Errors = validateStep2();
    if (Object.keys(step2Errors).length > 0) {
      setFieldErrors(step2Errors);
      const summary = tText("يرجى تصحيح الحقول المحددة قبل الإرسال.");
      setError(summary);
      showErrorDialog(Object.values(step2Errors).join("\n"), summary);
      return;
    }

    const oversized = files.find((file) => {
      const limit = getFileLimitBytes(file, uploadLimits);
      return limit !== null && file.size > limit;
    });
    if (oversized) {
      const limit = getFileLimitBytes(oversized, uploadLimits)!;
      const msg =
        lang === "en"
          ? `The file "${oversized.name}" (${formatSize(oversized.size)}) exceeds the allowed limit (${formatSize(limit)}).`
          : `حجم الملف «${oversized.name}» (${formatSize(oversized.size)}) يتجاوز الحد المسموح (${formatSize(limit)}).`;
      setAttachmentError(msg);
      const summary = tText("يرجى إزالة الملفات التي تتجاوز الحجم المسموح قبل الإرسال.");
      setError(summary);
      showErrorDialog(msg, summary);
      return;
    }

    setFieldErrors({});
    setAttachmentError("");
    setBusy(true);
    setBusyStage(tText("جارٍ التحقق من البيانات…"));
    setError("");
    try {
      const citizenPayload = {
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        phone: form.phone,
        national_id: form.national_id,
      };
      saveCitizenToSession(citizenPayload);

      let savedCitizen = citizenId;
      if (!savedCitizen) {
        setBusyStage(tText("جارٍ حفظ بيانات المواطن…"));
        const person = await api<Citizen>("/citizens/", {
          method: "POST",
          body: citizenPayload,
        });
        savedCitizen = person.id;
        setCitizenId(person.id);
      }
      if (idPhoto && savedCitizen && !idPhotoUploaded) {
        setBusyStage(tText("جارٍ رفع صورة الهوية…"));
        try {
          await upload(
            `/citizens/${savedCitizen}/id-image/?directorate_id=${form.directorate_id}`,
            idPhoto,
          );
        } catch (cause) {
          setStep(1);
          throw cause;
        }
        setIdPhotoUploaded(true);
      }
      let savedComplaint = createdId;
      if (!savedComplaint) {
        setBusyStage(tText("جارٍ إرسال الشكوى…"));
        const result = await api<Complaint>("/complaints/", {
          method: "POST",
          body: {
            citizen_id: savedCitizen,
            directorate_id: Number(form.directorate_id),
            title: form.title.trim(),
            details: form.details.trim(),
            address: form.address.trim() || undefined,
            latitude: form.latitude ?? undefined,
            longitude: form.longitude ?? undefined,
            complaint_type_id: Number(form.complaint_type_id),
            is_public: form.is_public,
          } satisfies ComplaintInput,
        });
        savedComplaint = result.id;
        setCreatedId(result.id);
        setComplaint(result);
      }
      if (files.length > 0) {
        setBusyStage(tText("جارٍ رفع المرفقات…"));
        for (const file of [...files]) {
          try {
            await upload(`/complaints/${savedComplaint}/attachments/`, file);
            setFiles((pending) => pending.filter((item) => item !== file));
          } catch (uploadCause) {
            const msg = friendlyUploadError(uploadCause, file.name, lang);
            setError(msg);
            setBusy(false);
            setBusyStage("");
            await alert({
              variant: "warning",
              title: lang === "en" ? "Attachment rejected" : "تم رفض المرفق",
              message:
                lang === "en"
                  ? `Your complaint was saved successfully, but this attachment could not be uploaded:\n${msg}`
                  : `تم استلام وحفظ شكواك بنجاح، لكن تعذر رفع هذا المرفق:\n${msg}`,
            });
            return;
          }
        }
      }
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : tText("تعذر إكمال الطلب.");
      setError(msg);
      setBusy(false);
      setBusyStage("");
      await alert({
        variant: "danger",
        title: lang === "en" ? "Something went wrong" : "حدث خطأ",
        message: msg,
      });
    } finally {
      setBusy(false);
      setBusyStage("");
    }
  }

  if (authorityScopeId && scopedAuthority.data && !scopedAuthority.data.accepting_complaints) {
    return (
      <div className="panel" role="status">
        <h1>
          <UiText source="الجهة لا تستقبل الشكاوى حاليًا" />
        </h1>
        <p className="muted">{scopedAuthority.data.name}</p>
        <Link
          className="btn secondary"
          to={`/?authority_id=${encodeURIComponent(authorityScopeId)}`}
        >
          <UiText source="العودة إلى صفحة الجهة" />
        </Link>
      </div>
    );
  }

  if (complaint && !error && !busy && files.length === 0) {
    const trackingHref = `/track?code=${encodeURIComponent(complaint.tracking_code)}`;
    return (
      <div className="panel" role="status" style={{ maxWidth: 640, margin: "auto" }}>
        <span className="empty-icon">
          <Check />
        </span>
        <span className="eyebrow">
          <UiText source="إيصال / محفوظ" />
        </span>
        <h1 style={{ color: "var(--brand-dark)" }}>
          <UiText source="تم استلام شكواك" />
        </h1>
        <p className="muted">
          <UiText source="احفظ رمز المتابعة، فبدونه لا يمكنك عرض تفاصيل الشكوى." />
        </p>

        <div className="status info code" dir="ltr" data-testid="tracking-code">
          {complaint.tracking_code}
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <button
            className="btn secondary"
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(complaint.tracking_code);
              setCodeSaved(true);
            }}
          >
            <Clipboard size={16} />
            <UiText source="نسخ الرمز" />
          </button>
          <button
            className="btn secondary"
            type="button"
            onClick={() => {
              downloadTrackingCode(complaint.tracking_code);
              setCodeSaved(true);
            }}
          >
            <UiText source="تنزيل الرمز" />
          </button>
          <Link className="btn" to={trackingHref} target="_blank" rel="noopener noreferrer">
            <UiText source="فتح المتابعة" />
          </Link>
        </div>

        <p className="muted" style={{ marginTop: 20 }}>
          <UiText source="برقمك الوطني ترى قائمة شكاويك وحالاتها. وبعد أن يتأكد الموظف من هويتك، يفتح لك رقمك الوطني مع هذا الرمز تفاصيل كل شكاويك." />
        </p>
        <div className="row" style={{ gap: 10 }}>
          <Link className="btn secondary" to="/access">
            <UiText source="عرض شكاواي" />
          </Link>
          <button className="btn secondary" type="button" onClick={startNewComplaint}>
            <UiText source="تقديم شكوى جديدة" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {busy && (
        <div
          role="dialog"
          aria-modal="true"
          aria-live="assertive"
          aria-label={tText("جارٍ إرسال الشكوى")}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            background: "rgba(15, 23, 42, 0.52)",
            backdropFilter: "blur(3px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            className="panel"
            style={{
              maxWidth: 380,
              width: "100%",
              textAlign: "center",
              padding: "28px 24px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
              boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)",
            }}
          >
            <Loader2
              size={36}
              style={{
                color: "var(--brand-dark, #1f4e5f)",
                animation: "spin 0.9s linear infinite",
              }}
            />
            <h2 style={{ margin: 0, fontSize: 20, color: "var(--brand-dark, #1f4e5f)" }}>
              {busyStage || tText("جارٍ إرسال الشكوى…")}
            </h2>
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              {tText("يرجى الانتظار وعدم إغلاق الصفحة أو تعديل البيانات حتى اكتمال الإرسال.")}
            </p>
          </div>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      <div
        className="panel"
        style={{ maxWidth: 820, margin: "auto" }}
        aria-busy={busy}
        aria-disabled={busy}
      >
        <span className="eyebrow">
          <UiText source="خدمة المواطن / شكوى جديدة" />
        </span>
        <h1 style={{ color: "var(--brand-dark)", fontSize: 30 }}>
          <UiText source="قدّم شكوى" />
        </h1>
        <p className="muted">
          <UiText source="يُستخدم رقم الهوية للتحقق من الملكية. لا يظهر في العرض العام." />
        </p>
        <div className="stepper">
          <div className={`step ${step === 1 ? "current" : ""}`}>
            ١ · <UiText source="بيانات المواطن" />
          </div>
          <div className={`step ${step === 2 ? "current" : ""}`}>
            ٢ · <UiText source="تفاصيل الشكوى" />
          </div>
        </div>
        {error && (
          <div className="status error" role="alert">
            {error}
          </div>
        )}
        {createdId && (
          <div className="status info">
            {tText("تم إنشاء الشكوى")}.{" "}
            <b className="code" dir="ltr">
              {complaint?.tracking_code}
            </b>{" "}
            {tText(
              "المرفقات المتبقية محفوظة في هذه الصفحة؛ أعد المحاولة لإكمال الرفع دون إنشاء شكوى جديدة.",
            )}
          </div>
        )}
        {step === 1 ? (
          <form
            key="citizen-identity-step"
            className="form-grid"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const validationErrors = validateStep1();
              if (Object.keys(validationErrors).length > 0) {
                setFieldErrors(validationErrors);
                const summary = tText("يرجى تصحيح الحقول المحددة قبل المتابعة.");
                setError(summary);
                showErrorDialog(Object.values(validationErrors).join("\n"), summary);
                return;
              }
              saveCitizenToSession({
                first_name: form.first_name.trim(),
                last_name: form.last_name.trim(),
                phone: form.phone,
                national_id: form.national_id,
              });
              setFieldErrors({});
              setError("");
              setStep(2);
            }}
          >
            <fieldset
              disabled={busy}
              style={{ display: "contents", border: 0, padding: 0, margin: 0 }}
            >
              <Field label="الاسم الأول">
                <input
                  required
                  minLength={2}
                  maxLength={50}
                  pattern="[^0-9٠-٩]{2,50}"
                  className="field"
                  aria-invalid={!!fieldErrors.first_name}
                  value={form.first_name}
                  onChange={(event) => set("first_name", event.target.value)}
                />
                {fieldErrors.first_name && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.first_name}
                  </p>
                )}
              </Field>
              <Field label="اسم العائلة">
                <input
                  required
                  minLength={2}
                  maxLength={50}
                  pattern="[^0-9٠-٩]{2,50}"
                  className="field"
                  aria-invalid={!!fieldErrors.last_name}
                  value={form.last_name}
                  onChange={(event) => set("last_name", event.target.value)}
                />
                {fieldErrors.last_name && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.last_name}
                  </p>
                )}
              </Field>
              <Field label="رقم الهاتف">
                <input
                  required
                  type="tel"
                  inputMode="numeric"
                  minLength={10}
                  maxLength={10}
                  pattern="09[0-9]{8}"
                  title={tText("يجب أن يتكون رقم الهاتف من 10 أرقام")}
                  placeholder="09********"
                  className="field"
                  dir="ltr"
                  aria-invalid={!!fieldErrors.phone}
                  value={form.phone}
                  onChange={(event) => set("phone", event.target.value.replace(/\D/g, ""))}
                />
                {fieldErrors.phone && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.phone}
                  </p>
                )}
              </Field>
              <Field label="الرقم الوطني">
                <input
                  required
                  inputMode="numeric"
                  minLength={11}
                  maxLength={11}
                  pattern="[0-9]{11}"
                  placeholder="00000000000"
                  title={tText("يجب أن يتكون الرقم الوطني من 11 رقمًا")}
                  className="field"
                  dir="ltr"
                  aria-invalid={!!fieldErrors.national_id}
                  value={form.national_id}
                  onChange={(event) => set("national_id", event.target.value.replace(/\D/g, ""))}
                />
                {fieldErrors.national_id && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.national_id}
                  </p>
                )}
              </Field>
              <Field label="صورة الهوية (مطلوبة)" full>
                <input
                  required={!idPhoto && !idPhotoUploaded}
                  type="file"
                  accept="image/*"
                  className="field"
                  aria-invalid={!!fieldErrors.id_photo}
                  onChange={async (event) => {
                    const selected = event.target.files?.[0];
                    if (!selected) return;
                    const imageLimit = uploadLimits?.image ?? null;
                    const prepared = await prepareUploadFile(selected, {
                      maxDimension: 1600,
                      quality: 0.85,
                      targetMaxBytes: imageLimit ?? undefined,
                    });
                    if (imageLimit !== null && prepared.size > imageLimit) {
                      setIdPhoto(null);
                      setIdPhotoUploaded(false);
                      event.target.value = "";
                      const msg =
                        lang === "en"
                          ? `ID image (${formatSize(prepared.size)}) exceeds the allowed limit (${formatSize(imageLimit)}).`
                          : `حجم صورة الهوية (${formatSize(prepared.size)}) يتجاوز الحد المسموح (${formatSize(imageLimit)}).`;
                      setFieldErrors((prev) => ({ ...prev, id_photo: msg }));
                      showErrorDialog(
                        msg,
                        lang === "en" ? "ID image too large" : "حجم صورة الهوية كبير",
                      );
                      return;
                    }
                    setIdPhoto(prepared);
                    setIdPhotoUploaded(false);
                    clearFieldError("id_photo");
                  }}
                  ref={idPhotoInputRef}
                />
                {uploadLimits?.image && (
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      marginTop: 8,
                      padding: "5px 12px",
                      borderRadius: 999,
                      background: "#f1f5f9",
                      border: "1px solid #dce4ec",
                      color: "#1f4e5f",
                      fontSize: 12.5,
                      fontWeight: 600,
                    }}
                  >
                    <ImageIcon size={14} aria-hidden="true" />
                    <span>
                      {lang === "en"
                        ? `Max size: ${formatSize(uploadLimits.image)}`
                        : `الحد الأقصى: ${formatSize(uploadLimits.image)}`}
                    </span>
                    <span style={{ color: "#64748b", fontWeight: 400 }}>
                      {lang === "en" ? "· Auto-compressed" : "· ضغط تلقائي"}
                    </span>
                  </div>
                )}
                {fieldErrors.id_photo && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.id_photo}
                  </p>
                )}
                {idPhoto && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="muted" dir="auto">
                      {tText("الصورة المحددة")}: {idPhoto.name}{" "}
                      <small dir="ltr">({formatSize(idPhoto.size)})</small>
                    </span>
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() => {
                        setIdPhoto(null);
                        setIdPhotoUploaded(false);
                        clearFieldError("id_photo");
                      }}
                    >
                      <UiText source="إزالة" />
                    </button>
                  </div>
                )}
                <p className="muted" style={{ marginTop: 6 }}>
                  <UiText source="يجب أن تكون صورة واضحة من الوجه الأمامي للبطاقة الشخصية بحيث تظهر الحواف الأربعة للبطاقة كاملة." />
                </p>
              </Field>
              <div className="form-field full row">
                <button className="btn" type="submit">
                  <UiText source="متابعة التفاصيل" /> <ArrowLeft size={16} />
                </button>
              </div>
            </fieldset>
          </form>
        ) : (
          <form
            key="complaint-details-step"
            className="form-grid"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <fieldset
              disabled={busy}
              style={{ display: "contents", border: 0, padding: 0, margin: 0 }}
            >
              <Field label="عنوان الشكوى">
                <input
                  required
                  minLength={5}
                  className="field"
                  aria-invalid={!!fieldErrors.title}
                  value={form.title}
                  onChange={(event) => set("title", event.target.value)}
                />
                {fieldErrors.title && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.title}
                  </p>
                )}
              </Field>
              <Field label="الجهة">
                <select
                  className="field"
                  required
                  aria-invalid={!!fieldErrors.directorate_id}
                  value={form.directorate_id}
                  onChange={(event) => {
                    const next = event.target.value;
                    set("directorate_id", next);
                    set("complaint_type_id", "");
                    setAttachmentError("");
                    setBrandAuthority(next);
                  }}
                >
                  <option value="">
                    <UiText source="اختر جهة" />
                  </option>
                  {directorates.data?.map((directorate) => (
                    <option key={directorate.id} value={directorate.id}>
                      {directorate.hierarchy_path ?? directorate.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.directorate_id && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.directorate_id}
                  </p>
                )}
                {directorates.error && (
                  <CitizenLoadError
                    message={tText("تعذر تحميل الجهات.")}
                    onRetry={() => void directorates.refetch()}
                  />
                )}
              </Field>
              <Field label="نوع الشكوى" full>
                <select
                  className="field"
                  required
                  aria-invalid={!!fieldErrors.complaint_type_id}
                  value={form.complaint_type_id}
                  disabled={complaintTypes.isLoading || !!complaintTypes.error}
                  onChange={(event) => set("complaint_type_id", event.target.value)}
                >
                  <option value="">{tText("اختر نوع الشكوى")}</option>
                  {complaintTypes.data?.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.complaint_type_id && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.complaint_type_id}
                  </p>
                )}
                {complaintTypes.isLoading && (
                  <p className="muted">{tText("جارٍ تحميل الأنواع…")}</p>
                )}
                {complaintTypes.error && (
                  <CitizenLoadError
                    message={tText("تعذر تحميل أنواع الشكاوى.")}
                    onRetry={() => void complaintTypes.refetch()}
                  />
                )}
                {(() => {
                  const selected = complaintTypes.data?.find(
                    (type) => String(type.id) === form.complaint_type_id,
                  );
                  if (!selected) return null;
                  return (
                    <div className="status info" style={{ marginTop: 10 }}>
                      {selected.description && <p>{selected.description}</p>}
                      <b>{tText("المدة التقديرية")}: </b>
                      {selected.is_system
                        ? tText("لا توجد مهلة تقديرية لهذا النوع.")
                        : selected.sla_duration_minutes
                          ? formatDuration(selected.sla_duration_minutes, lang)
                          : tText("لم تُحدد المدة لهذا النوع بعد.")}
                      {!selected.is_system && selected.sla_duration_minutes && (
                        <small className="muted" style={{ display: "block" }}>
                          {tText("مدة متواصلة من وقت تقديم الشكوى، وليست أيام دوام.")}
                        </small>
                      )}
                    </div>
                  );
                })()}
              </Field>
              <Field label="الموقع (اختياري)" full>
                <div className="row" style={{ gap: 8, alignItems: "center" }}>
                  <input
                    className="field"
                    style={{ flex: 1, minWidth: 200 }}
                    value={form.address}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, address: event.target.value }))
                    }
                    placeholder={tText("مثال: الحي، الشارع، أو معلم قريب")}
                  />
                  <button
                    type="button"
                    className={`btn secondary btn-progress${locBusy ? " is-busy" : ""}`}
                    disabled={locBusy}
                    onClick={pickGpsLocation}
                  >
                    {form.latitude != null
                      ? tText("تم تحديد الموقع ✓")
                      : tText("تحديد موقعي (GPS)")}
                  </button>
                </div>
                {form.latitude != null && form.longitude != null && (
                  <div
                    className="row"
                    style={{
                      marginTop: 8,
                      padding: "7px 10px",
                      borderRadius: 9,
                      background: "#eef6eb",
                      border: "1px solid #cfe2c8",
                      color: "#31552b",
                      fontSize: 12.5,
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span dir="ltr">
                      {form.latitude.toFixed(5)}, {form.longitude.toFixed(5)}
                    </span>
                    <div className="row" style={{ gap: 10 }}>
                      <a
                        href={`https://maps.google.com/?q=${form.latitude},${form.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{ textDecoration: "underline", fontWeight: 700 }}
                      >
                        {tText("فتح على الخريطة")}
                      </a>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ padding: "2px 8px", fontSize: 12 }}
                        onClick={() =>
                          setForm((prev) => ({ ...prev, latitude: null, longitude: null }))
                        }
                      >
                        {tText("إزالة")}
                      </button>
                    </div>
                  </div>
                )}
              </Field>
              <Field label="التفاصيل" full>
                <textarea
                  required
                  minLength={10}
                  rows={5}
                  className="field"
                  aria-invalid={!!fieldErrors.details}
                  value={form.details}
                  onChange={(event) => set("details", event.target.value)}
                />
                <small className="muted" style={{ display: "block", marginTop: 4 }}>
                  {form.details.trim().length} / 10
                </small>
                {fieldErrors.details && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {fieldErrors.details}
                  </p>
                )}
              </Field>
              <Field label="مرفقات اختيارية" full>
                <input
                  type="file"
                  multiple
                  className="field"
                  onChange={(event) => {
                    void addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
                {uploadLimits && (
                  <div
                    aria-label={
                      lang === "en" ? "Allowed file sizes" : "الحدود المسموحة لحجم الملفات"
                    }
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                      marginTop: 10,
                    }}
                  >
                    {[
                      {
                        key: "image",
                        label: lang === "en" ? "Image" : "صورة",
                        size: uploadLimits.image,
                        icon: <ImageIcon size={14} aria-hidden="true" />,
                      },
                      {
                        key: "document",
                        label: lang === "en" ? "Document" : "مستند",
                        size: uploadLimits.document,
                        icon: <FileText size={14} aria-hidden="true" />,
                      },
                      {
                        key: "video",
                        label: lang === "en" ? "Video" : "فيديو",
                        size: uploadLimits.video,
                        icon: <Film size={14} aria-hidden="true" />,
                      },
                      {
                        key: "audio",
                        label: lang === "en" ? "Audio" : "صوت",
                        size: uploadLimits.audio,
                        icon: <Mic size={14} aria-hidden="true" />,
                      },
                    ]
                      .filter((item) => typeof item.size === "number" && item.size > 0)
                      .map((item) => (
                        <div
                          key={item.key}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 11px",
                            borderRadius: 10,
                            background: "#f8fafc",
                            border: "1px solid #e2e8f0",
                            fontSize: 12.5,
                            color: "#334155",
                          }}
                        >
                          <span style={{ color: "#1f4e5f", display: "inline-flex" }}>
                            {item.icon}
                          </span>
                          <span style={{ fontWeight: 600 }}>{item.label}</span>
                          <span
                            dir="ltr"
                            style={{
                              padding: "1px 6px",
                              borderRadius: 999,
                              background: "#ebf3f5",
                              color: "#1f4e5f",
                              fontWeight: 700,
                              fontSize: 11.5,
                            }}
                          >
                            {formatSize(item.size!)}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
                {attachmentError && (
                  <p
                    className="muted"
                    role="alert"
                    style={{ color: "var(--danger, #b42318)", marginTop: 4 }}
                  >
                    {attachmentError}
                  </p>
                )}
              </Field>
              <div className="form-field full">
                <p className="muted">
                  <UiText source="مرفقات الشكوى منفصلة عن صورة الهوية." />
                </p>
                {files.length > 0 && (
                  <ul className="file-selection-list" aria-label={tText("مرفقات الشكوى المحددة")}>
                    {files.map((file, index) => (
                      <li key={`${file.name}-${file.lastModified}-${index}`}>
                        <span dir="auto">
                          {file.name}{" "}
                          <small className="muted" dir="ltr">
                            ({formatSize(file.size)})
                          </small>
                        </span>
                        <button
                          type="button"
                          className="btn secondary"
                          aria-label={`${tText("إزالة مرفق")} ${file.name}`}
                          onClick={() =>
                            setFiles((selected) => selected.filter((_, i) => i !== index))
                          }
                        >
                          <UiText source="إزالة" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <label className="form-field full status info">
                <input
                  type="checkbox"
                  checked={form.is_public}
                  onChange={(event) => set("is_public", event.target.checked)}
                />{" "}
                {tText(
                  "نشر نص الشكوى اختياريًا. لا تدرج بيانات تعريفية؛ الهوية والمرفقات لا تُنشر.",
                )}
              </label>
              <div className="form-field full row">
                <button type="button" className="btn secondary" onClick={() => setStep(1)}>
                  <UiText source="السابق" />
                </button>
                <button
                  disabled={busy}
                  className={`btn btn-progress${busy ? " is-busy" : ""}`}
                  type="submit"
                >
                  {busy ? <UiText source="جارٍ الإرسال…" /> : <UiText source="إرسال الشكوى" />}{" "}
                  <Upload size={16} />
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </div>
    </>
  );
}
