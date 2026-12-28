import { useState, type FormEvent } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../../shared/api/client";
import { useResource } from "../../shared/api/hooks";
import type { SessionEmployee } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { hasGlobalPermission } from "../employee/permissions";
import { useSession } from "../../shared/api/hooks";
import { AdminAlert, AdminPage, useAdminSave } from "./AdminPage";
import { Modal } from "../../shared/ui/Modal";

type RoleRecord = {
  id: number;
  code: string;
  name: string;
  description?: string;
  permissions: string[];
  is_system?: boolean;
  assigned_count: number;
};
type PermissionOption = { code: string; name: string; description?: string };
type RoleDraft = { code: string; name: string; description: string; permissions: string[] };
const fixedRoles: Record<string, string> = {
  system_admin: "إدارة كاملة لجميع الهيئات والإعدادات والمستخدمين.",
  main_authority_admin:
    "إدارة الهيئة الرئيسية ومديرياتها وموظفيها وأنواع الشكاوى وإعداداتها وهويتها.",
  sub_authority_manager: "إدارة الشكاوى والإحصاءات وموظفي الهيئة الفرعية ضمن نطاقها.",
  complaint_employee: "إدارة الشكاوى التي تسمح بها الصلاحيات ضمن النطاق.",
};

export function RolesAdmin() {
  const { lang, tText } = useI18n();
  const session = useSession();
  const allowed = hasGlobalPermission(session.data as SessionEmployee | undefined, "rbac.manage");
  const roles = useResource<RoleRecord[]>("/admin/roles", lang, allowed);
  const permissions = useResource<PermissionOption[]>("/admin/permissions", lang, allowed);
  const save = useAdminSave();
  const [tab, setTab] = useState<"roles" | "permissions">("roles");
  const [editor, setEditor] = useState<RoleRecord | "new" | null>(null);
  const [permissionRole, setPermissionRole] = useState<RoleRecord | null>(null);
  const [draft, setDraft] = useState<RoleDraft>({
    code: "",
    name: "",
    description: "",
    permissions: [],
  });
  const fixedLabel: Record<string, string> = {
    system_admin: "مدير النظام",
    main_authority_admin: "مدير هيئة رئيسية",
    // sub_authority_manager: "مدير هيئة فرعية",
    complaint_employee: "موظف شكاوى",
  };

  function editRole(role: RoleRecord | "new") {
    setEditor(role);
    setDraft(
      role === "new"
        ? { code: "", name: "", description: "", permissions: [] }
        : {
            code: role.code,
            name: role.name,
            description: role.description ?? "",
            permissions: [...role.permissions],
          },
    );
  }

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const isNew = editor === "new";
    const payload = isNew
      ? draft
      : { name: draft.name, description: draft.description, permissions: draft.permissions };
    const saved = await save.run(() =>
      api(isNew ? "/admin/roles" : `/admin/roles/${(editor as RoleRecord).id}`, {
        method: isNew ? "POST" : "PUT",
        body: payload,
      }),
    );
    if (saved) {
      setEditor(null);
      await roles.refetch();
    }
  }

  async function deleteRole(role: RoleRecord) {
    if (!window.confirm(`حذف الدور «${role.name}»؟`)) return;
    const deleted = await save.run(() => api(`/admin/roles/${role.id}`, { method: "DELETE" }));
    if (deleted) await roles.refetch();
  }

  return (
    <AdminPage
      title={tText("الأدوار والصلاحيات")}
      subtitle={tText(
        "الأدوار الأربعة الرئيسية ثابتة، ويمكن إنشاء أدوار مخصصة بصلاحيات النظام المتاحة.",
      )}
      headerAction={
        <button className="btn" type="button" onClick={() => editRole("new")}>
          <Plus size={16} /> {tText("إضافة دور")}
        </button>
      }
    >
      <div
        className="row"
        role="tablist"
        aria-label={tText("الأدوار والصلاحيات")}
        style={{ gap: 8, margin: "14px 0" }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "roles"}
          className={tab === "roles" ? "btn" : "btn secondary"}
          onClick={() => setTab("roles")}
        >
          {tText("الأدوار")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "permissions"}
          className={tab === "permissions" ? "btn" : "btn secondary"}
          onClick={() => setTab("permissions")}
        >
          {tText("الصلاحيات المتاحة")}
        </button>
      </div>
      <AdminAlert text={save.message} isError={save.isError} />
      {roles.isLoading ? (
        <div className="skeleton" />
      ) : roles.error ? (
        <div className="status error" role="alert">
          {tText("تعذر تحميل الأدوار")}
        </div>
      ) : tab === "roles" ? (
        <div className="role-card-grid">
          {roles.data?.map((role) => (
            <article className="role-card panel" key={role.code}>
              <div className="role-card-heading">
                <ShieldCheck size={20} aria-hidden="true" />
                <div>
                  <h2>{fixedLabel[role.code] ?? role.name}</h2>
                  <p className="muted">
                    {fixedRoles[role.code] ?? role.description ?? tText("دور مخصص لصلاحيات محددة.")}
                  </p>
                  {!role.is_system && (
                    <small className="muted">
                      {tText("الموظفون المسند إليهم")}: {role.assigned_count}
                    </small>
                  )}
                </div>
              </div>
              <div className="row" style={{ gap: 8, marginTop: 12 }}>
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => setPermissionRole(role)}
                >
                  {tText("عرض الصلاحيات")}
                </button>
                {!role.is_system && (
                  <>
                    <button
                      className="btn secondary"
                      type="button"
                      disabled={role.assigned_count > 0}
                      onClick={() => editRole(role)}
                    >
                      {tText("تعديل")}
                    </button>
                    <button
                      className="btn secondary"
                      type="button"
                      disabled={role.assigned_count > 0 || save.busy}
                      onClick={() => void deleteRole(role)}
                      aria-label={`${tText("حذف")} ${role.name}`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : permissions.isLoading ? (
        <div className="skeleton" />
      ) : permissions.error ? (
        <div className="status error" role="alert">
          {tText("تعذر تحميل كتالوج الصلاحيات")}
        </div>
      ) : (
        <div className="grid">
          {permissions.data?.map((permission) => (
            <article className="panel" key={permission.code}>
              <strong>{permission.name}</strong> <code dir="ltr">{permission.code}</code>
              {permission.description && <p className="muted">{permission.description}</p>}
            </article>
          ))}
        </div>
      )}
      {permissionRole && (
        <Modal
          title={`${tText("صلاحيات الدور")}: ${permissionRole.name}`}
          onClose={() => setPermissionRole(null)}
        >
          <div className="role-permission-list">
            {permissionRole.permissions.map((permission) => {
              const item = permissions.data?.find((candidate) => candidate.code === permission);
              return (
                <code key={permission} title={item?.name}>
                  {permission}
                </code>
              );
            })}
          </div>
        </Modal>
      )}
      {editor && (
        <Modal
          title={
            editor === "new"
              ? tText("إضافة دور مخصص")
              : `${tText("تعديل الدور")}: ${(editor as RoleRecord).name}`
          }
          onClose={() => setEditor(null)}
        >
          <form className="form-grid" onSubmit={(event) => void saveRole(event)}>
            {editor === "new" && (
              <label className="field-label full">
                {tText("رمز الدور")}
                <input
                  className="field"
                  required
                  minLength={2}
                  maxLength={60}
                  pattern="[a-z][a-z0-9_]*"
                  value={draft.code}
                  onChange={(event) => setDraft({ ...draft, code: event.target.value })}
                />
              </label>
            )}
            <label className="field-label full">
              {tText("اسم الدور")}
              <input
                className="field"
                required
                minLength={2}
                maxLength={150}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>
            <label className="field-label full">
              {tText("الوصف")}
              <textarea
                className="field"
                maxLength={2000}
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>
            <fieldset className="full">
              <legend>{tText("الصلاحيات")}</legend>
              {permissions.data?.map((permission) => (
                <label
                  className="row"
                  key={permission.code}
                  style={{ justifyContent: "space-between" }}
                >
                  <span>
                    {permission.name} <code dir="ltr">{permission.code}</code>
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.permissions.includes(permission.code)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        permissions: event.target.checked
                          ? [...draft.permissions, permission.code]
                          : draft.permissions.filter((code) => code !== permission.code),
                      })
                    }
                  />
                </label>
              ))}
            </fieldset>
            <div className="full row">
              <button className="btn" type="submit" disabled={save.busy}>
                {tText("حفظ الدور")}
              </button>
              <button className="btn secondary" type="button" onClick={() => setEditor(null)}>
                {tText("إلغاء")}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </AdminPage>
  );
}
