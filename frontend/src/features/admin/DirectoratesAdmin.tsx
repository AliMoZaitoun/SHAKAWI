import { useState } from "react";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { ApiError, api } from "../../shared/api/client";
import type { Directorate } from "../../shared/api/types";
import { useResource, useSession } from "../../shared/api/hooks";
import { hasGlobalPermission } from "../employee/permissions";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { AdminAlert, AdminPage, useAdminSave } from "./AdminPage";
import { AdminDialog } from "./AdminDialog";
import { useConfirm } from "../../shared/ui/ConfirmDialog";
import "./admin-ui.css";

type DirectorateForm = {
  name: string;
  description: string;
  location: string;
  is_active: boolean;
  parent_id: string;
  access_expires_at: string;
};

const blankForm: DirectorateForm = {
  name: "",
  description: "",
  location: "",
  is_active: true,
  parent_id: "",
  access_expires_at: "",
};

function toLocalDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function DirectoratesAdmin() {
  const { lang, tText } = useI18n();
  const query = useResource<Directorate[]>("/admin/directorates", lang);
  const session = useSession();
  const canManageAvailability = hasGlobalPermission(session.data, "directorates.manage");
  const save = useAdminSave();
  const [editing, setEditing] = useState<Directorate | null>(null);
  const [form, setForm] = useState<DirectorateForm>(blankForm);
  const [show, setShow] = useState(false);
  const [searchName, setSearchName] = useState("");
  const [parentFilter, setParentFilter] = useState("");
  const [expiryFilter, setExpiryFilter] = useState("");
  const visibleDirectorates = (query.data ?? []).filter((item) => {
    const matchesName = item.name
      .toLocaleLowerCase(lang)
      .includes(searchName.trim().toLocaleLowerCase(lang));
    const matchesParent =
      !parentFilter ||
      (parentFilter === "__none"
        ? item.parent_id === null
        : item.parent_id === Number(parentFilter));
    const expiresAt = item.access_expires_at ? new Date(item.access_expires_at).getTime() : null;
    const now = Date.now();
    const days = expiresAt == null ? null : (expiresAt - now) / 86_400_000;
    const matchesExpiry =
      !expiryFilter ||
      (expiryFilter === "disabled" && !item.is_active) ||
      (expiryFilter === "expired" && item.is_active && days != null && days <= 0) ||
      (expiryFilter === "3days" && item.is_active && days != null && days > 0 && days <= 3) ||
      (expiryFilter === "week" && item.is_active && days != null && days > 3 && days <= 7) ||
      (expiryFilter === "month" && item.is_active && days != null && days > 7 && days <= 30) ||
      (expiryFilter === "later" && item.is_active && days != null && days > 30) ||
      (expiryFilter === "none" && item.is_active && item.parent_id === null && days == null);
    return matchesName && matchesParent && matchesExpiry;
  });
  const { confirm } = useConfirm();

  function begin(directorate?: Directorate) {
    setEditing(directorate ?? null);
    setForm(
      directorate
        ? {
            name: directorate.name,
            description: directorate.description,
            location: directorate.location,
            is_active: directorate.is_active,
            parent_id: directorate.parent_id ? String(directorate.parent_id) : "",
            access_expires_at: directorate.access_expires_at
              ? toLocalDateTime(directorate.access_expires_at)
              : "",
          }
        : { ...blankForm },
    );
    setShow(true);
  }

  function descendantsOf(rootId: number) {
    const descendants = new Set([rootId]);
    let foundNew = true;
    while (foundNew) {
      foundNew = false;
      for (const item of query.data ?? []) {
        if (item.parent_id && descendants.has(item.parent_id) && !descendants.has(item.id)) {
          descendants.add(item.id);
          foundNew = true;
        }
      }
    }
    return descendants;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const succeeded = await save.run(() =>
      api(editing ? `/admin/directorates/${editing.id}` : "/admin/directorates", {
        method: editing ? "PUT" : "POST",
        body: {
          ...form,
          parent_id: form.parent_id ? Number(form.parent_id) : null,
          access_expires_at: form.access_expires_at
            ? new Date(form.access_expires_at).toISOString()
            : null,
        },
      }),
    );
    if (succeeded) setShow(false);
  }

  async function remove(directorate: Directorate) {
    const approved = await confirm({
      title: tText("حذف مديرية"),
      message: `${tText("هل تريد حذف هذه المديرية؟")}\n${directorate.name}`,
      confirmText: tText("حذف"),
      variant: "danger",
    });
    if (!approved) return;

    await save.run(async () => {
      try {
        await api(`/admin/directorates/${directorate.id}`, { method: "DELETE" });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          const deactivate = await confirm({
            title: tText("تعذر الحذف"),
            message: tText(
              "لا يمكن حذف مديرية مرتبطة بأبناء أو أنواع شكاوى أو شكاوى. هل تريد تعطيلها بدلًا من ذلك؟",
            ),
            confirmText: tText("تعطيل"),
            variant: "warning",
          });
          if (deactivate) {
            await api(`/admin/directorates/${directorate.id}`, {
              method: "PUT",
              body: {
                name: directorate.name,
                description: directorate.description,
                location: directorate.location,
                is_active: false,
                parent_id: directorate.parent_id,
                access_expires_at: directorate.access_expires_at ?? null,
              },
            });
            return;
          }
        }
        throw error;
      }
    });
  }

  return (
    <AdminPage
      title="إدارة المديريات"
      required="directorates.manage"
      globalOnly={false}
      subtitle="إنشاء وتعديل المديريات. عند وجود شكاوى مرتبطة، عطّل المديرية بدل حذفها."
      headerAction={
        <button className="btn" type="button" disabled={save.busy} onClick={() => begin()}>
          <Plus size={17} aria-hidden="true" />
          <UiText source="إضافة مديرية" />
        </button>
      }
    >
      {query.isLoading ? (
        <div className="skeleton" />
      ) : query.error ? (
        <div className="status error" role="alert">
          {tText("تعذر تحميل المديريات")}
          <button className="btn secondary" type="button" onClick={() => void query.refetch()}>
            <UiText source="إعادة المحاولة" />
          </button>
        </div>
      ) : query.data?.length ? (
        <>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
              alignItems: "end",
              margin: "12px 0",
            }}
          >
            <label className="field-label">
              <UiText source="بحث باسم المديرية" />
              <input
                className="field"
                value={searchName}
                onChange={(event) => setSearchName(event.target.value)}
                placeholder={tText("اكتب اسم المديرية")}
              />
            </label>
            <label className="field-label">
              <UiText source="فلترة حسب المديرية الأب" />
              <select
                className="field"
                value={parentFilter}
                onChange={(event) => setParentFilter(event.target.value)}
              >
                <option value="">{tText("كل المديريات")}</option>
                <option value="__none">{tText("بدون مديرية أب")}</option>
                {query.data.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.hierarchy_path ?? item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              <UiText source="حالة الانتهاء" />
              <select
                className="field"
                value={expiryFilter}
                onChange={(event) => setExpiryFilter(event.target.value)}
              >
                <option value="">{tText("كل الحالات")}</option>
                <option value="disabled">{tText("معطلة")}</option>
                <option value="3days">{tText("تنتهي خلال 3 أيام")}</option>
                <option value="week">{tText("تنتهي خلال أسبوع")}</option>
                <option value="month">{tText("تنتهي خلال شهر")}</option>
                <option value="later">{tText("تنتهي بعد أكثر من شهر")}</option>
                <option value="none">{tText("هيئات بلا مهلة")}</option>
                <option value="expired">{tText("منتهية")}</option>
              </select>
            </label>
          </div>
          <div className="admin-role-meta muted">
            <span>
              <Building2 size={15} aria-hidden="true" /> {visibleDirectorates.length}{" "}
              <UiText source="مديرية" />
            </span>
            <span>
              {visibleDirectorates.filter((item) => item.is_active).length} <UiText source="نشطة" />
            </span>
          </div>
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table>
              <thead>
                <tr>
                  {[
                    "المديرية",
                    "المديرية الأب",
                    "الموقع",
                    "الحالة",
                    "الرابط العام",
                    "المدير الحالي",
                    "إجراء",
                  ].map((heading) => (
                    <th key={heading}>
                      <UiText source={heading} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleDirectorates.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      {tText("لا توجد مديريات مطابقة للفلاتر.")}
                    </td>
                  </tr>
                )}
                {visibleDirectorates.map((directorate) => (
                  <tr key={directorate.id}>
                    <td>
                      <b>{directorate.hierarchy_path ?? directorate.name}</b>
                      {directorate.description && (
                        <div className="muted">{directorate.description}</div>
                      )}
                    </td>
                    <td>{directorate.parent_name ?? tText("بدون مديرية أب")}</td>
                    <td>{directorate.location || "—"}</td>
                    <td>
                      {(() => {
                        const expired =
                          !!directorate.access_expires_at &&
                          new Date(directorate.access_expires_at) <= new Date();
                        const available = directorate.is_active && !expired;
                        return (
                          <>
                            <span className={`badge ${available ? "" : "red"}`}>
                              {tText(available ? "نشطة" : "معطلة")}
                            </span>
                            {directorate.access_expires_at && (
                              <small className="muted" style={{ display: "block" }}>
                                {tText("تنتهي")}:{" "}
                                {new Date(directorate.access_expires_at).toLocaleString(lang)}
                              </small>
                            )}
                          </>
                        );
                      })()}
                    </td>
                    <td>
                      <div className="admin-row-actions">
                        <a
                          href={`/?authority_id=${encodeURIComponent(directorate.public_id)}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {tText("فتح الصفحة العامة")}
                        </a>
                        {!directorate.parent_id && (
                          <a
                            href={`/api/v1/complaints/public/submit-qr.png?authority_id=${encodeURIComponent(directorate.public_id)}&download=true`}
                            download
                          >
                            {tText("تنزيل QR")}
                          </a>
                        )}
                      </div>
                    </td>
                    <td>{directorate.current_manager?.full_name ?? tText("غير معيّن")}</td>
                    <td>
                      <div className="admin-row-actions">
                        <button
                          className="admin-icon-button"
                          type="button"
                          title={tText("تعديل")}
                          aria-label={`${tText("تعديل")} ${directorate.name}`}
                          disabled={save.busy}
                          onClick={() => begin(directorate)}
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </button>
                        <button
                          className="admin-icon-button danger"
                          type="button"
                          title={tText(
                            directorate.can_delete === false
                              ? "لا يمكن حذف هذه المديرية، عطّلها بدلًا من ذلك"
                              : "حذف / تعطيل",
                          )}
                          aria-label={`${tText("حذف / تعطيل")} ${directorate.name}`}
                          disabled={save.busy || directorate.can_delete === false}
                          style={
                            directorate.can_delete === false
                              ? { opacity: 0.4, cursor: "not-allowed" }
                              : undefined
                          }
                          onClick={() => void remove(directorate)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="admin-empty">
          <Building2 size={24} aria-hidden="true" />
          <p>
            <UiText source="لا توجد مديريات بعد." />
          </p>
          <button className="btn" type="button" onClick={() => begin()}>
            <Plus size={17} aria-hidden="true" />
            <UiText source="إضافة مديرية" />
          </button>
        </div>
      )}
      {!show && <AdminAlert text={save.message} isError={save.isError} />}
      {show && (
        <AdminDialog
          title={editing ? "تعديل مديرية" : "مديرية جديدة"}
          onClose={() => setShow(false)}
        >
          <p className="muted admin-dialog-intro">
            <UiText source="المديرية الأعلى تشمل المديريات التابعة في نطاق صلاحياتها." />
          </p>
          <form className="admin-dialog-form" onSubmit={(event) => void submit(event)}>
            <div className="form-grid">
              {(["name", "description", "location"] as const).map((key) => (
                <label key={key} className="field-label">
                  <UiText
                    source={{ name: "الاسم", description: "الوصف", location: "الموقع" }[key]}
                  />
                  <input
                    required={key === "name"}
                    className="field"
                    value={form[key]}
                    onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                  />
                </label>
              ))}
              <label className="field-label">
                <UiText source="المديرية الأب" />
                <select
                  className="field"
                  value={form.parent_id}
                  onChange={(event) => setForm({ ...form, parent_id: event.target.value })}
                >
                  <option value="">{tText("بدون مديرية أب")}</option>
                  {(query.data ?? [])
                    .filter((item) => !editing || !descendantsOf(editing.id).has(item.id))
                    .map((item) => (
                      <option
                        key={item.id}
                        value={item.id}
                        disabled={!item.is_active && editing?.parent_id !== item.id}
                      >
                        {item.hierarchy_path ?? item.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <label className="row">
              <input
                type="checkbox"
                checked={form.is_active}
                disabled={!!editing && editing.parent_id === null && !canManageAvailability}
                onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              />
              <UiText source="نشطة" />
            </label>
            {!form.parent_id && canManageAvailability && (
              <label className="field-label">
                <UiText source="انتهاء صلاحية الهيئة الرئيسية" />
                <input
                  className="field"
                  type="datetime-local"
                  value={form.access_expires_at}
                  onChange={(event) => setForm({ ...form, access_expires_at: event.target.value })}
                />
                <small className="muted">
                  {tText(
                    "اتركه فارغًا دون تاريخ انتهاء. عند التعطيل أو انتهاء الصلاحية تُمنع دخولات جميع موظفي الهيئة ومديرياتها.",
                  )}
                </small>
              </label>
            )}
            <AdminAlert text={save.message} isError={save.isError} />
            <div className="admin-dialog-footer">
              <button className="btn" disabled={save.busy}>
                <UiText source="حفظ" />
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={save.busy}
                onClick={() => setShow(false)}
              >
                <UiText source="إلغاء" />
              </button>
            </div>
          </form>
        </AdminDialog>
      )}
    </AdminPage>
  );
}
