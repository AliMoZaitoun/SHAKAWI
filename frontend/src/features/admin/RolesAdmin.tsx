import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../../shared/api/client";
import { useResource, useSession } from "../../shared/api/hooks";
import type { SessionEmployee } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";
import { useConfirm } from "../../shared/ui/ConfirmDialog";
import { hasGlobalPermission } from "../employee/permissions";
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

const HIDDEN_ROLE_CODES = new Set(["sub_authority_manager"]);

const fixedRoles: Record<string, string> = {
  system_admin: "إدارة كاملة لجميع الهيئات والإعدادات والمستخدمين.",
  main_authority_admin:
    "إدارة الهيئة الرئيسية ومديرياتها وموظفيها وأنواع الشكاوى وإعداداتها وهويتها.",
  complaint_employee: "إدارة الشكاوى التي تسمح بها الصلاحيات ضمن النطاق.",
};

const GROUP_LABELS: Record<string, [string, string]> = {
  complaints: ["الشكاوى", "Complaints"],
  complaint_types: ["أنواع الشكاوى", "Complaint Types"],
  evidence: ["الأدلة والاستكمال", "Evidence"],
  notifications: ["الإشعارات", "Notifications"],
  reports: ["التقارير والإحصاءات", "Reports & Analytics"],
  public: ["العرض العام", "Public View"],
  authority: ["إعدادات الهيئة", "Authority Settings"],
  directorates: ["الهيئات والمديريات", "Directorates"],
  employees: ["الموظفون", "Employees"],
  rbac: ["الأدوار والصلاحيات", "Roles & Permissions"],
  branding: ["الهوية البصرية", "Branding"],
  files: ["إدارة الملفات", "File Management"],
  audit: ["سجل التدقيق", "Audit Log"],
  // translations: ["اللغات والترجمة", "Languages & Translations"],
};

function getGroupKey(code: string) {
  return code.split(".")[0] || "other";
}

function getGroupTitle(groupKey: string, lang: string) {
  const pair = GROUP_LABELS[groupKey];
  if (pair) return lang === "en" ? pair[1] : pair[0];
  return lang === "en" ? groupKey : `أخرى (${groupKey})`;
}

export function RolesAdmin() {
  const { lang, tText } = useI18n();
  const { confirm } = useConfirm();
  const session = useSession();
  const allowed = hasGlobalPermission(session.data as SessionEmployee | undefined, "rbac.manage");
  const roles = useResource<RoleRecord[]>("/admin/roles", lang, allowed);
  const permissions = useResource<PermissionOption[]>("/admin/permissions", lang, allowed);
  const save = useAdminSave();
  const [tab, setTab] = useState<"roles" | "permissions">("roles");
  const [editor, setEditor] = useState<RoleRecord | "new" | null>(null);
  const [permissionRole, setPermissionRole] = useState<RoleRecord | null>(null);
  const [permSearch, setPermSearch] = useState("");
  const [draft, setDraft] = useState<RoleDraft>({
    code: "",
    name: "",
    description: "",
    permissions: [],
  });

  const fixedLabel: Record<string, string> = {
    system_admin: "مدير النظام",
    main_authority_admin: "مدير هيئة رئيسية",
    complaint_employee: "موظف شكاوى",
  };

  const visibleRoles = useMemo(
    () => (roles.data ?? []).filter((role) => !HIDDEN_ROLE_CODES.has(role.code)),
    [roles.data],
  );

  const groupedAllPermissions = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    const map = new Map<string, PermissionOption[]>();
    for (const perm of permissions.data ?? []) {
      if (q && !perm.code.toLowerCase().includes(q) && !perm.name.toLowerCase().includes(q)) {
        continue;
      }
      const key = getGroupKey(perm.code);
      const list = map.get(key) ?? [];
      list.push(perm);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [permissions.data, permSearch]);

  const groupedViewPermissions = useMemo(() => {
    if (!permissionRole) return [];
    const map = new Map<string, { code: string; name: string }[]>();
    for (const code of permissionRole.permissions) {
      const meta = permissions.data?.find((item) => item.code === code);
      const key = getGroupKey(code);
      const list = map.get(key) ?? [];
      list.push({ code, name: meta?.name ?? code });
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [permissionRole, permissions.data]);

  function editRole(role: RoleRecord | "new") {
    if (role !== "new" && role.is_system) return;
    setEditor(role);
    setPermSearch("");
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

  function toggleGroupPermissions(groupCodes: string[], selectAll: boolean) {
    setDraft((prev) => {
      const set = new Set(prev.permissions);
      for (const code of groupCodes) {
        if (selectAll) set.add(code);
        else set.delete(code);
      }
      return { ...prev, permissions: Array.from(set) };
    });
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
    const ok = await confirm({
      variant: "danger",
      title: lang === "en" ? "Delete role" : "حذف الدور",
      message:
        lang === "en"
          ? `Are you sure you want to delete the role "${role.name}"?`
          : `حذف الدور «${role.name}»؟`,
      confirmText: tText("حذف"),
    });
    if (!ok) return;
    const deleted = await save.run(() => api(`/admin/roles/${role.id}`, { method: "DELETE" }));
    if (deleted) await roles.refetch();
  }

  return (
    <AdminPage
      title={tText("الأدوار والصلاحيات")}
      subtitle={tText("الأدوار الرئيسية ثابتة، ويمكن إنشاء أدوار مخصصة بصلاحيات النظام المتاحة.")}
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
          {visibleRoles.map((role) => (
            <article
              key={role.id}
              className="panel"
              style={{
                display: "flex",
                flexDirection: "column",
                height: "100%",
                gap: 10,
                borderRadius: 14,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                    {fixedLabel[role.code] ?? role.name}
                  </h3>
                  <small style={{ color: "var(--muted, #6b7280)", fontSize: 12 }}>
                    {role.code}
                  </small>
                </div>
                {role.is_system && (
                  <span
                    className="badge"
                    style={{
                      whiteSpace: "nowrap",
                      fontSize: 12,
                      padding: "4px 10px",
                      borderRadius: 999,
                      background: "#f1f3ee",
                      color: "#3f4d39",
                    }}
                  >
                    {tText("دور نظام")}
                  </span>
                )}
              </div>

              <p
                style={{
                  margin: 0,
                  minHeight: "4.8em",
                  lineHeight: 1.6,
                  fontSize: 14,
                  color: "var(--text-secondary, #4b5563)",
                  display: "-webkit-box",
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
                title={role.description || fixedRoles[role.code] || ""}
              >
                {role.description || fixedRoles[role.code] || tText("لا يوجد وصف لهذا الدور.")}
              </p>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  fontSize: 13,
                  color: "var(--muted, #6b7280)",
                }}
              >
                <span>
                  {tText("الصلاحيات")}: <strong>{role.permissions.length}</strong>
                </span>
                <span>
                  {tText("المستخدمون")}: <strong>{role.assigned_count}</strong>
                </span>
              </div>

              <div
                style={{
                  marginTop: "auto",
                  paddingTop: 12,
                  borderTop: "1px solid #e5e7eb",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <button
                  type="button"
                  onClick={() => setPermissionRole(role)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "7px 14px",
                    borderRadius: 10,
                    border: "1px solid #d7dad2",
                    background: "#f6f7f4",
                    color: "#2f3b2a",
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  <ShieldCheck size={15} />
                  {tText("الصلاحيات")}
                </button>

                {!role.is_system && (
                  <button
                    type="button"
                    onClick={() => editRole(role)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "7px 14px",
                      borderRadius: 10,
                      border: "1px solid #d7dad2",
                      background: "#ffffff",
                      color: "#2f3b2a",
                      fontWeight: 600,
                      fontSize: 13,
                      cursor: "pointer",
                    }}
                  >
                    {tText("تعديل")}
                  </button>
                )}

                {!role.is_system && (
                  <button
                    type="button"
                    onClick={() => deleteRole(role)}
                    disabled={role.assigned_count > 0}
                    title={
                      role.assigned_count > 0
                        ? tText("لا يمكن حذف دور مرتبط بموظفين")
                        : tText("حذف الدور")
                    }
                    aria-label={tText("حذف الدور")}
                    style={{
                      marginInlineStart: "auto",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      border: "1px solid #fecaca",
                      background: "#fef2f2",
                      color: "#dc2626",
                      cursor: role.assigned_count > 0 ? "not-allowed" : "pointer",
                      opacity: role.assigned_count > 0 ? 0.5 : 1,
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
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
          title={`${tText("صلاحيات الدور")}: ${fixedLabel[permissionRole.code] ?? permissionRole.name}`}
          onClose={() => setPermissionRole(null)}
        >
          <div
            style={{
              maxHeight: 420,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              paddingInlineEnd: 4,
            }}
          >
            {groupedViewPermissions.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                {lang === "en" ? "No permissions assigned." : "لا توجد صلاحيات مسندة لهذا الدور."}
              </p>
            ) : (
              groupedViewPermissions.map(([groupKey, items]) => (
                <div
                  key={groupKey}
                  style={{
                    border: "1px solid rgba(100, 116, 139, 0.2)",
                    borderRadius: 10,
                    padding: 12,
                    background: "rgba(248, 250, 252, 0.7)",
                  }}
                >
                  <div
                    className="row"
                    style={{
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 8,
                    }}
                  >
                    <strong style={{ fontSize: 13.5, color: "var(--brand-dark, #1f4e5f)" }}>
                      {getGroupTitle(groupKey, lang)}
                    </strong>
                    <span className="badge">{items.length}</span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {items.map((item) => (
                      <span
                        key={item.code}
                        className="badge"
                        title={item.code}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "4px 10px",
                        }}
                      >
                        <span>{item.name}</span>
                        <code dir="ltr" style={{ fontSize: 11, opacity: 0.75 }}>
                          {item.code}
                        </code>
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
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
                rows={2}
                maxLength={2000}
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </label>

            <fieldset
              className="full"
              style={{
                border: "1px solid rgba(100, 116, 139, 0.22)",
                borderRadius: 10,
                padding: 12,
                margin: 0,
                gridColumn: "1 / -1",
              }}
            >
              <legend style={{ padding: "0 6px", fontWeight: 600 }}>
                {tText("الصلاحيات")} ({draft.permissions.length} / {permissions.data?.length ?? 0})
              </legend>

              <div className="row" style={{ gap: 8, alignItems: "center", marginBottom: 10 }}>
                <Search size={16} className="muted" aria-hidden="true" />
                <input
                  type="search"
                  className="field"
                  style={{ flex: 1 }}
                  value={permSearch}
                  onChange={(event) => setPermSearch(event.target.value)}
                  placeholder={
                    lang === "en"
                      ? "Search permissions by name or code..."
                      : "ابحث عن صلاحية بالاسم أو الرمز…"
                  }
                />
              </div>

              <div
                style={{
                  maxHeight: 320,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  paddingInlineEnd: 4,
                }}
              >
                {groupedAllPermissions.map(([groupKey, items]) => {
                  const codes = items.map((item) => item.code);
                  const allSelected = codes.every((code) => draft.permissions.includes(code));
                  return (
                    <div
                      key={groupKey}
                      style={{
                        border: "1px solid rgba(100, 116, 139, 0.18)",
                        borderRadius: 8,
                        padding: 10,
                        background: "rgba(248, 250, 252, 0.6)",
                      }}
                    >
                      <div
                        className="row"
                        style={{
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 8,
                        }}
                      >
                        <strong style={{ fontSize: 13, color: "var(--brand-dark, #1f4e5f)" }}>
                          {getGroupTitle(groupKey, lang)} ({items.length})
                        </strong>
                        <button
                          type="button"
                          className="btn secondary"
                          style={{ padding: "2px 8px", fontSize: 12 }}
                          onClick={() => toggleGroupPermissions(codes, !allSelected)}
                        >
                          {allSelected
                            ? lang === "en"
                              ? "Clear group"
                              : "إلغاء الكل"
                            : lang === "en"
                              ? "Select all"
                              : "تحديد الكل"}
                        </button>
                      </div>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))",
                          gap: 16,
                          alignItems: "stretch",
                        }}
                      >
                        {items.map((permission) => {
                          const checked = draft.permissions.includes(permission.code);
                          return (
                            <label
                              key={permission.code}
                              style={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: 8,
                                padding: "6px 8px",
                                borderRadius: 6,
                                cursor: "pointer",
                                background: checked ? "rgba(31, 78, 95, 0.08)" : "#fff",
                                border: checked
                                  ? "1px solid rgba(31, 78, 95, 0.35)"
                                  : "1px solid rgba(100, 116, 139, 0.16)",
                                fontSize: 13,
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                style={{ marginTop: 3 }}
                                onChange={(event) =>
                                  setDraft({
                                    ...draft,
                                    permissions: event.target.checked
                                      ? [...draft.permissions, permission.code]
                                      : draft.permissions.filter(
                                          (code) => code !== permission.code,
                                        ),
                                  })
                                }
                              />
                              <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                                <span style={{ fontWeight: 500 }}>{permission.name}</span>
                                <code dir="ltr" style={{ fontSize: 11, color: "#64748b" }}>
                                  {permission.code}
                                </code>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {groupedAllPermissions.length === 0 && (
                  <p className="muted" style={{ textAlign: "center", margin: "12px 0" }}>
                    {lang === "en" ? "No matching permissions." : "لا توجد صلاحيات مطابقة للبحث."}
                  </p>
                )}
              </div>
            </fieldset>

            <div
              className="full row"
              style={{
                gridColumn: "1 / -1",
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                gap: 8,
                paddingTop: 12,
                borderTop: "1px solid #e5e7eb",
              }}
            >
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
