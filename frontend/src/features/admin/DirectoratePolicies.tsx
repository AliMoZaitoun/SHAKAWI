import { useResource } from "../../shared/api/hooks";
import { api } from "../../shared/api/client";
import { useAdminSave, AdminAlert } from "./AdminPage";
import { useI18n } from "../../shared/i18n/I18n";

type Policy = {
  directorate_id: number;
  name: string;
  allow_type_creation: boolean;
  allow_employee_creation: boolean;
};

/** System admin only: controls whether each authority may add complaint types / employees. */
export function DirectoratePolicies() {
  const { lang } = useI18n();
  const query = useResource<Policy[]>("/admin/directorate-policies", lang);
  const save = useAdminSave();
  if (query.isLoading || query.error || !query.data?.length) return null;

  async function toggle(row: Policy, key: "allow_type_creation" | "allow_employee_creation") {
    const body = {
      allow_type_creation: row.allow_type_creation,
      allow_employee_creation: row.allow_employee_creation,
      [key]: !row[key],
    };
    const ok = await save.run(() =>
      api(`/admin/directorate-policies/${row.directorate_id}`, { method: "PUT", body }),
    );
    if (ok) void query.refetch();
  }

  return (
    <section style={{ marginTop: 24 }}>
      <h3>صلاحيات الهيئات (مدير النظام)</h3>
      <p className="muted">تحكّم بسماح كل هيئة بإضافة أنواع شكاوى جديدة أو موظفين جدد.</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>الهيئة</th>
              <th>إضافة أنواع</th>
              <th>إضافة موظفين</th>
            </tr>
          </thead>
          <tbody>
            {query.data.map((row) => (
              <tr key={row.directorate_id}>
                <td>{row.name}</td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`إضافة أنواع - ${row.name}`}
                    checked={row.allow_type_creation}
                    disabled={save.busy}
                    onChange={() => void toggle(row, "allow_type_creation")}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`إضافة موظفين - ${row.name}`}
                    checked={row.allow_employee_creation}
                    disabled={save.busy}
                    onChange={() => void toggle(row, "allow_employee_creation")}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AdminAlert text={save.message} isError={save.isError} />
    </section>
  );
}