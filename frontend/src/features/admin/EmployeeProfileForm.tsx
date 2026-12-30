import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Check, UserRound, X } from "lucide-react";
import type { Directorate, Employee } from "../../shared/api/types";
import { UiText } from "../../shared/i18n/UiText";

export type EmployeeDraft = {
  first_name: string;
  last_name: string;
  phone: string;
  username: string;
  password: string;
  directorate_id: string;
  role_id: string;
  is_active: boolean;
};

export function EmployeeProfileForm({
  form,
  editing,
  directorates,
  roles = [],
  requireDirectorate = false,
  busy,
  setForm,
  close,
  submit,
  tText,
  message,
  messageIsError,
}: {
  form: EmployeeDraft;
  editing: Employee | null;
  directorates: Directorate[];
  roles?: { id: number; name: string; code?: string }[];
  requireDirectorate?: boolean;
  busy: boolean;
  setForm: Dispatch<SetStateAction<EmployeeDraft>>;
  close: () => void;
  submit: (body: Record<string, unknown>) => Promise<void>;
  tText: (source: string) => string;
  message: string;
  messageIsError: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const legacyMulti = (editing?.role_assignments.length ?? 0) > 1;
  const [confirmLegacy, setConfirmLegacy] = useState(false);

  const visibleRoles = roles.filter(
    (role) => role.code !== "sub_authority_manager" || String(role.id) === form.role_id,
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="employee-modal employee-profile-modal"
      aria-labelledby="employee-profile-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form
        className="employee-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          const body = editing
            ? {
                first_name: form.first_name,
                last_name: form.last_name,
                phone: form.phone,
                directorate_id: form.directorate_id ? Number(form.directorate_id) : null,
                is_active: form.is_active,
                ...(form.role_id
                  ? { role_id: Number(form.role_id), confirm_legacy_role_change: confirmLegacy }
                  : {}),
              }
            : {
                first_name: form.first_name,
                last_name: form.last_name,
                phone: form.phone,
                username: form.username,
                password: form.password,
                directorate_id: form.directorate_id ? Number(form.directorate_id) : null,
                role_id: Number(form.role_id),
              };
          void submit(body);
        }}
      >
        <header className="employee-dialog-header">
          <div className="employee-dialog-title">
            <span className="employee-dialog-icon">
              <UserRound size={18} />
            </span>
            <div>
              <span className="eyebrow">
                <UiText source={editing ? "ملف الموظف" : "حساب جديد"} />
              </span>
              <h2 id="employee-profile-title">
                <UiText source={editing ? "تعديل موظف" : "حساب موظف جديد"} />
              </h2>
            </div>
          </div>
          <button
            type="button"
            className="employee-icon-button"
            onClick={close}
            aria-label={tText("إغلاق")}
          >
            <X size={18} />
          </button>
        </header>

        <p className="employee-dialog-intro">{tText("بيانات الموظف ونطاقه التنظيمي الأساسي.")}</p>

        {message && (
          <div
            className={`employee-save-message ${messageIsError ? "error" : "success"}`}
            role={messageIsError ? "alert" : "status"}
          >
            {message}
          </div>
        )}

        <div className="employee-dialog-grid">
          {(["first_name", "last_name", "phone"] as const).map((key, index) => (
            <label key={key}>
              {tText(
                {
                  first_name: "الاسم الأول",
                  last_name: "اسم العائلة",
                  phone: "الهاتف",
                }[key],
              )}
              <input
                autoFocus={index === 0}
                className="field"
                type={key === "phone" ? "tel" : "text"}
                inputMode={key === "phone" ? "numeric" : undefined}
                dir={key === "phone" ? "ltr" : undefined}
                maxLength={key === "phone" ? 10 : undefined}
                pattern={key === "phone" ? "09[0-9]{8}" : undefined}
                title={key === "phone" ? "يجب أن يبدأ الرقم بـ 09 ويتكون من 10 أرقام" : undefined}
                placeholder={key === "phone" ? "09XXXXXXXX" : undefined}
                required={true}
                value={form[key]}
                onChange={(event) => {
                  const value =
                    key === "phone"
                      ? event.target.value.replace(/\D/g, "").slice(0, 10)
                      : event.target.value;
                  setForm({ ...form, [key]: value });
                }}
              />
            </label>
          ))}
          {!editing && (
            <>
              <label>
                {tText("اسم الدخول")}
                <input
                  required
                  autoComplete="username"
                  className="field"
                  value={form.username}
                  onChange={(event) => setForm({ ...form, username: event.target.value })}
                />
              </label>
              <label>
                {tText("كلمة مرور (12+)")}
                <input
                  required
                  minLength={12}
                  type="password"
                  autoComplete="new-password"
                  className="field"
                  value={form.password}
                  onChange={(event) => setForm({ ...form, password: event.target.value })}
                />
              </label>
            </>
          )}
          <label className="employee-dialog-wide">
            {tText("المديرية الأساسية")}
            <select
              className="field"
              required={requireDirectorate}
              value={form.directorate_id}
              onChange={(event) => setForm({ ...form, directorate_id: event.target.value })}
            >
              {!requireDirectorate && <option value="">{tText("بدون مديرية")}</option>}
              {directorates.map((directorate) => (
                <option key={directorate.id} value={directorate.id}>
                  {directorate.hierarchy_path ?? directorate.name}
                </option>
              ))}
            </select>
            <small>{tText("مسار الموظف التنظيمي الأساسي.")}</small>
          </label>
          <label className="employee-dialog-wide">
            {tText("الدور")}
            <select
              className="field"
              required={!editing}
              value={form.role_id || (visibleRoles.length === 1 ? String(visibleRoles[0].id) : "")}
              onChange={(event) => setForm({ ...form, role_id: event.target.value })}
            >
              {visibleRoles.length !== 1 && <option value="">{tText("اختر الدور")}</option>}
              {visibleRoles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {legacyMulti && form.role_id && (
          <label className="employee-active-toggle">
            <span>
              <strong>حساب قديم بعدة أدوار</strong>
              <small>سيتم استبدال كل أدواره الحالية بالدور المختار. أوافق على تغيير أدواره.</small>
            </span>
            <input
              type="checkbox"
              checked={confirmLegacy}
              onChange={(event) => setConfirmLegacy(event.target.checked)}
            />
            <i aria-hidden="true" />
          </label>
        )}

        {editing && (
          <label className="employee-active-toggle">
            <span>
              <strong>{tText("الحساب نشط")}</strong>
              <small>{tText("يمكن للموظف استخدام حسابه في البوابة.")}</small>
            </span>
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
            />
            <i aria-hidden="true" />
          </label>
        )}

        <footer className="employee-dialog-footer">
          <button type="button" className="btn ghost" onClick={close}>
            <UiText source="إغلاق" />
          </button>
          <button className="btn employee-save-button" disabled={busy}>
            <Check size={16} />
            <UiText source="حفظ الملف" />
          </button>
        </footer>
      </form>
    </dialog>
  );
}
