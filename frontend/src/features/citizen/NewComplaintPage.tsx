import { useEffect, useRef, useState } from "react";
import { setBrandAuthority } from "../../shared/branding/Branding";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Check, Clipboard, Upload } from "lucide-react";
import { api, upload } from "../../shared/api/client";
import { useDirectorates, useResource } from "../../shared/api/hooks";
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
  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    phone: "",
    national_id: "",
    title: "",
    details: "",
    complaint_type_id: "",
    directorate_id: "",
    is_public: true,
  });
  const complaintTypes = useResource<ComplaintType[]>(
    form.directorate_id
      ? `/complaint-types?directorate_id=${form.directorate_id}`
      : "/complaint-types?directorate_id=0",
    lang,
    !!form.directorate_id,
  );
  const [idPhoto, setIdPhoto] = useState<File | null>(null);
  const [idPhotoUploaded, setIdPhotoUploaded] = useState(false);
  const idPhotoInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [citizenId, setCitizenId] = useState<number | null>(null);
  const [complaint, setComplaint] = useState<Complaint | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [createdId, setCreatedId] = useState<number | null>(null);

  const clearFieldError = (name: string) => {
    setFieldErrors((previous) => {
      if (!previous[name]) return previous;
      const next = { ...previous };
      delete next[name];
      return next;
    });
  };

  const set = (name: keyof typeof form, value: string | boolean) => {
    setForm((previous) => ({ ...previous, [name]: value }));
    clearFieldError(name);
  };

  function addFiles(selectedList: FileList | null) {
    if (!selectedList || selectedList.length === 0) return;
    const incoming = Array.from(selectedList);
    setFiles((previous) => {
      const existingKeys = new Set(previous.map((f) => `${f.name}-${f.size}-${f.lastModified}`));
      const uniqueIncoming = incoming.filter(
        (f) => !existingKeys.has(`${f.name}-${f.size}-${f.lastModified}`),
      );
      return [...previous, ...uniqueIncoming];
    });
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

  useEffect(() => {
    if (!authorityScopeId) {
      setBrandAuthority("");
      return;
    }
    // The authority scope is an opaque GUID. Default the complaint to that
    // authority's own integer id once it resolves (the catalog lists it and its
    // active descendants), and clear any type chosen for a different target.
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
      setError(tText("يرجى تصحيح بيانات المواطن قبل الإرسال."));
      setStep(1);
      return;
    }

    const step2Errors = validateStep2();
    if (Object.keys(step2Errors).length > 0) {
      setFieldErrors(step2Errors);
      setError(tText("يرجى تصحيح الحقول المحددة قبل الإرسال."));
      return;
    }

    setFieldErrors({});
    setBusy(true);
    setError("");
    try {
      let savedCitizen = citizenId;
      if (!savedCitizen) {
        const person = await api<Citizen>("/citizens/", {
          method: "POST",
          body: {
            first_name: form.first_name.trim(),
            last_name: form.last_name.trim(),
            phone: form.phone,
            national_id: form.national_id,
          },
        });
        savedCitizen = person.id;
        setCitizenId(person.id);
      }
      if (idPhoto && savedCitizen && !idPhotoUploaded) {
        try {
          await upload(
            `/citizens/${savedCitizen}/id-image/?directorate_id=${form.directorate_id}`,
            idPhoto,
          );
        } catch (cause) {
          setStep(1); // let the citizen pick another photo
          throw cause;
        }
        setIdPhotoUploaded(true);
      }
      let savedComplaint = createdId;
      if (!savedComplaint) {
        const result = await api<Complaint>("/complaints/", {
          method: "POST",
          body: {
            citizen_id: savedCitizen,
            directorate_id: Number(form.directorate_id),
            title: form.title.trim(),
            details: form.details.trim(),
            complaint_type_id: Number(form.complaint_type_id),
            is_public: form.is_public,
          } satisfies ComplaintInput,
        });
        savedComplaint = result.id;
        setCreatedId(result.id);
        setComplaint(result);
      }
      for (const file of [...files]) {
        await upload(`/complaints/${savedComplaint}/attachments/`, file);
        setFiles((pending) => pending.filter((item) => item !== file));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText("تعذر إكمال الطلب."));
    } finally {
      setBusy(false);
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
            onClick={() => void navigator.clipboard?.writeText(complaint.tracking_code)}
          >
            <Clipboard size={16} />
            <UiText source="نسخ الرمز" />
          </button>
          <button
            className="btn secondary"
            type="button"
            onClick={() => downloadTrackingCode(complaint.tracking_code)}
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
        <Link className="btn secondary" to="/access">
          <UiText source="عرض شكاواي" />
        </Link>
      </div>
    );
  }

  return (
    <div className="panel" style={{ maxWidth: 820, margin: "auto" }} aria-disabled={busy}>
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
              setError(tText("يرجى تصحيح الحقول المحددة قبل المتابعة."));
              return;
            }
            setFieldErrors({});
            setError("");
            setStep(2);
          }}
        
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
              onChange={(event) => {
                const selected = event.target.files?.[0];
                if (!selected) return;
                setIdPhoto(selected);
                setIdPhotoUploaded(false);
                clearFieldError("id_photo");
              }}
              ref={idPhotoInputRef}
            />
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
                  {tText("الصورة المحددة")}: {idPhoto.name}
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
            {complaintTypes.isLoading && <p className="muted">{tText("جارٍ تحميل الأنواع…")}</p>}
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
                addFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </Field>
          <div className="form-field full">
            <p className="muted">
              <UiText source="مرفقات الشكوى منفصلة عن صورة الهوية." />
            </p>
            {files.length > 0 && (
              <ul className="file-selection-list" aria-label={tText("مرفقات الشكوى المحددة")}>
                {files.map((file, index) => (
                  <li key={`${file.name}-${file.lastModified}-${index}`}>
                    <span dir="auto">{file.name}</span>
                    <button
                      type="button"
                      className="btn secondary"
                      aria-label={`${tText("إزالة مرفق")} ${file.name}`}
                      onClick={() => setFiles((selected) => selected.filter((_, i) => i !== index))}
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
            {tText("نشر نص الشكوى اختياريًا. لا تدرج بيانات تعريفية؛ الهوية والمرفقات لا تُنشر.")}
          </label>
          <div className="form-field full row">
            <button type="button" className="btn secondary" onClick={() => setStep(1)}>
              <UiText source="السابق" />
            </button>
            <button disabled={busy} className="btn" type="submit">
              {busy ? <UiText source="جارٍ الإرسال…" /> : <UiText source="إرسال الشكوى" />}{" "}
              <Upload size={16} />
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
