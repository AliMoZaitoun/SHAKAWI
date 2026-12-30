import { useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, Search, Tags, Trash2 } from "lucide-react";
import { api } from "../../shared/api/client";
import { useResource, useSession } from "../../shared/api/hooks";
import type { ComplaintType, Directorate } from "../../shared/api/types";
import { formatDuration } from "../../shared/formatDuration";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { AdminAlert, AdminPage, useAdminSave } from "./AdminPage";
import { AdminDialog } from "./AdminDialog";
import "./admin-ui.css";
import { useConfirm } from "@/shared/ui/ConfirmDialog";

const MINUTES_PER_DAY = 1440;
const MAX_DAYS = Math.floor(5_256_000 / MINUTES_PER_DAY);
const PAGE_SIZE = 20;

type DurationUnit = "minutes" | "hours" | "days" | "weeks";
type FormState = {
  name: string;
  description: string;
  amount: string;
  unit: DurationUnit;
  directorate_id: string;
  inherit_to_children: boolean;
  is_active: boolean;
};

type ComplaintTypesResponse =
  | ComplaintType[]
  | { items: ComplaintType[]; total: number; page?: number; page_size?: number };

const blank: FormState = {
  name: "",
  description: "",
  amount: "",
  unit: "days",
  directorate_id: "",
  inherit_to_children: false,
  is_active: true,
};
const unitMinutes: Record<DurationUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 1440,
  weeks: 10080,
};

function initialForm(type?: ComplaintType): FormState {
  if (!type) return { ...blank };
  const minutes = type.sla_duration_minutes ?? 0;
  const unit: DurationUnit =
    minutes && minutes % unitMinutes.weeks === 0
      ? "weeks"
      : minutes && minutes % unitMinutes.days === 0
        ? "days"
        : minutes && minutes % unitMinutes.hours === 0
          ? "hours"
          : "minutes";
  return {
    name: type.name,
    description: type.description,
    amount: minutes ? String(minutes / unitMinutes[unit]) : "",
    unit,
    directorate_id: type.directorate_id ? String(type.directorate_id) : "",
    inherit_to_children: Boolean(type.inherit_to_children),
    is_active: type.is_active,
  };
}

export function ComplaintTypesAdmin() {
  const { lang, tText } = useI18n();
  const [filterDirectorateId, setFilterDirectorateId] = useState("");
  const [searchName, setSearchName] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterActive, setFilterActive] = useState<"" | "true" | "false">("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchName.trim());
    }, 400);
    return () => clearTimeout(timer);
  }, [searchName]);

  const queryParams = new URLSearchParams();
  if (filterDirectorateId) queryParams.set("directorate_id", filterDirectorateId);
  if (filterActive !== "") queryParams.set("is_active", filterActive);
  if (debouncedSearch) queryParams.set("search", debouncedSearch);
  queryParams.set("paginate", "true");
  queryParams.set("page", String(page));
  queryParams.set("page_size", String(PAGE_SIZE));

  const queryPath = `/admin/complaint-types?${queryParams.toString()}`;
  const query = useResource<ComplaintTypesResponse>(queryPath, lang);
  const save = useAdminSave();
  const dirs = useResource<Directorate[]>("/directorates", lang);
  const session = useSession();
  const { confirm } = useConfirm();
  const directorateOptions = dirs.data ?? [];
  const typeScope = session.data?.permissions?.["complaint_types.manage"]?.directorate_ids;
  const availableDirectorates = directorateOptions.filter(
    (d) => typeScope === null || Boolean(typeScope?.includes(d.id)),
  );
  const directorateName = (id?: number | null) =>
    id ? (directorateOptions.find((d) => d.id === id)?.hierarchy_path ?? `#${id}`) : tText("عام");
  const [editing, setEditing] = useState<ComplaintType | null>(null);
  const editingHasComplaints = Boolean(
  (editing as (ComplaintType & { has_complaints?: boolean }) | null)?.has_complaints,
);
const [form, setForm] = useState<FormState>(blank);
  const [show, setShow] = useState(false);

  const rawData = query.data;
  const isPaged = Boolean(rawData && !Array.isArray(rawData));
  const visibleTypes = Array.isArray(rawData) ? rawData : (rawData?.items ?? []);
  const totalCount = rawData && !Array.isArray(rawData) ? rawData.total : visibleTypes.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasFilters = Boolean(filterDirectorateId || filterActive !== "" || debouncedSearch);

  function begin(type?: ComplaintType) {
    setEditing(type ?? null);
    const next = initialForm(type);
    if (!type && filterDirectorateId) next.directorate_id = filterDirectorateId;
    setForm(next);
    setShow(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const duration = editing?.is_system
      ? null
      : form.amount
        ? Number(form.amount) * unitMinutes[form.unit]
        : null;
    if (
      !editing?.is_system &&
      form.is_active &&
      (!duration || !Number.isSafeInteger(duration) || duration > 5_256_000)
    ) {
      save.setMessage(tText("أدخل مهلة صحيحة لا تتجاوز عشر سنوات."));
      return;
    }
    const ok = await save.run(() =>
      api(editing ? `/admin/complaint-types/${editing.id}` : "/admin/complaint-types", {
        method: editing ? "PUT" : "POST",
        body: {
          name: form.name.trim(),
          description: form.description.trim(),
          sla_duration_minutes: duration,
          ...(editing ? { is_active: form.is_active } : {}),
          directorate_id: Number(form.directorate_id),
          inherit_to_children: form.inherit_to_children,
        },
      }),
    );
    if (ok) setShow(false);
  }

  return (
   <AdminPage
      title="أنواع الشكاوى"
      required="complaint_types.manage"
      globalOnly={false}
      subtitle="أضف أنواعًا موحّدة، وحدد المدة التقديرية ووصفًا يساعد المواطن على إعداد شكواه."
      headerAction={
        <button className="btn" type="button" disabled={save.busy} onClick={() => begin()}>
          <Plus size={17} aria-hidden="true" />
          <UiText source="إضافة نوع" />
        </button>
      }
    >
      <div
        className="row"
        style={{
          justifyContent: "space-between",
          alignItems: "end",
          flexWrap: "wrap",
          gap: 12,
          margin: "12px 0",
        }}
      >
        <label className="field-label" style={{ minWidth: 240 }}>
          <UiText source="فلترة حسب الهيئة أو المديرية" />
          <select
            className="field"
            value={filterDirectorateId}
            onChange={(event) => {
              setFilterDirectorateId(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{tText("كل الهيئات والمديريات")}</option>
            {availableDirectorates.map((d) => (
              <option key={d.id} value={d.id}>
                {d.hierarchy_path ?? d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label" style={{ minWidth: 240 }}>
          <UiText source="بحث باسم النوع" />
          <span className="row" style={{ gap: 8 }}>
            <Search size={16} aria-hidden="true" />
            <input
              className="field"
              value={searchName}
              onChange={(event) => {
                setSearchName(event.target.value);
                setPage(1);
              }}
              placeholder={tText("اكتب اسم النوع")}
            />
          </span>
        </label>
        <label className="field-label" style={{ minWidth: 180 }}>
          <UiText source="الحالة" />
          <select
            className="field"
            value={filterActive}
            onChange={(event) => {
              setFilterActive(event.target.value as "" | "true" | "false");
              setPage(1);
            }}
          >
            <option value="">{tText("الكل")}</option>
            <option value="true">{tText("نشط")}</option>
            <option value="false">{tText("معطل")}</option>
          </select>
        </label>
      </div>
      {query.isLoading ? (
        <div className="skeleton" />
      ) : query.error ? (
        <div className="status error" role="alert">
          {tText("تعذر تحميل أنواع الشكاوى.")}
          <button className="btn secondary" type="button" onClick={() => void query.refetch()}>
            <UiText source="إعادة المحاولة" />
          </button>
        </div>
      ) : visibleTypes.length ? (
        <>
          <div className="admin-role-meta muted">
            <span>
              <Tags size={15} aria-hidden="true" /> {totalCount}{" "}
              <UiText source="نوع شكوى" />
            </span>
            <span>
              {visibleTypes.filter((item) => item.is_active).length} <UiText source="نشط" />
            </span>
          </div>
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table>
              <thead>
                <tr>
                  {["النوع", "الهيئة / المديرية", "المدة التقديرية", "الحالة", "إجراء"].map(
                    (heading) => (
                      <th key={heading}>
                        <UiText source={heading} />
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleTypes.map((type) => (
                  <tr key={type.id}>
                    <td>
                      <b>{type.name}</b>
                      {type.description && <div className="muted">{type.description}</div>}
                      {/* {type.inherit_to_children && (
                        <small className="muted">{tText("موروث للمديريات الأبناء")}</small>
                      )} */}
                    </td>
                    <td>{directorateName(type.directorate_id)}</td>
                    <td>
                      {type.is_system
                        ? tText("لا توجد مهلة")
                        : type.sla_duration_minutes
                          ? formatDuration(type.sla_duration_minutes, lang)
                          : tText("غير محددة بعد")}
                    </td>
                    <td>
                      <span className={`badge ${type.is_active ? "" : "red"}`}>
                        {tText(type.is_active ? "نشط" : "معطل")}
                      </span>
                    </td>
                    <td>
                      <button
                        className="admin-icon-button"
                        type="button"
                        title={tText("تعديل")}
                        aria-label={`${tText("تعديل")} ${type.name}`}
                        disabled={save.busy}
                        onClick={() => begin(type)}
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      {(() => {
  const typeMeta = type as ComplaintType & {
    can_delete?: boolean;
    has_complaints?: boolean;
  };
  const canDelete =
    typeMeta.can_delete !== undefined
      ? typeMeta.can_delete
      : !type.is_system && !typeMeta.has_complaints;
  return canDelete ? (
    <button
      className="admin-icon-button"
      type="button"
      title={tText("حذف")}
      aria-label={`${tText("حذف")} ${type.name}`}
      disabled={save.busy}
      onClick={async () => {
        if (
          !window.confirm(
            `${tText("حذف النوع")} «${type.name}»؟ ${tText("لا يُحذف إن كان مرتبطًا بشكاوى.")}`,
          )
        )
          return;
        const ok = await save.run(() =>
          api(`/admin/complaint-types/${type.id}`, { method: "DELETE" }),
        );
        if (ok) void query.refetch();
      }}
    >
      <Trash2 size={16} aria-hidden="true" />
    </button>
  ) : null;
})()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {isPaged && totalPages > 1 && (
            <div
              className="row"
              style={{ justifyContent: "space-between", alignItems: "center", marginTop: 12 }}
            >
              <span className="muted">
                {tText("صفحة")} {page} / {totalPages} ({totalCount} {tText("نوع شكوى")})
              </span>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={page <= 1 || query.isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {tText("السابق")}
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={page >= totalPages || query.isLoading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  {tText("التالي")}
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="admin-empty">
          <Tags size={24} aria-hidden="true" />
          <p>
            <UiText
              source={hasFilters ? "لا توجد نتائج مطابقة للبحث." : "لا توجد أنواع شكاوى بعد."}
            />
          </p>
          <button className="btn" type="button" onClick={() => begin()}>
            <Plus size={17} aria-hidden="true" />
            <UiText source="إضافة نوع" />
          </button>
        </div>
      )}
      {!show && <AdminAlert text={save.message} isError={save.isError} />}
      {show && (
        <AdminDialog
          title={editing ? "تعديل نوع الشكوى" : "نوع شكوى جديد"}
          onClose={() => setShow(false)}
        >
          <form className="admin-dialog-form" onSubmit={(event) => void submit(event)}>
            <div className="form-grid">
              <label className="field-label">
                <UiText source="الاسم بالعربية" />
                <input
  className="field"
  required
  minLength={2}
  maxLength={50}
  disabled={editingHasComplaints}
  value={form.name}
  onChange={(event) => setForm({ ...form, name: event.target.value })}
/>
              </label>
              <label className="field-label">
                <UiText source="المدة التقديرية" />
                <div className="row" style={{ gap: 8 }}>
                  <input
                    className="field"
                    style={{ flex: 1, minWidth: 0 }}
                    type="number"
                    min="1"
                    step="1"
                    required={form.is_active && !editing?.is_system}
                    disabled={Boolean(editing?.is_system)}
                    value={form.amount}
                    placeholder={editing?.is_system ? tText("نوع «أخرى» بلا مهلة") : ""}
                    onChange={(event) => setForm({ ...form, amount: event.target.value })}
                  />
                  <select
                    className="field"
                    style={{ width: "auto" }}
                    aria-label={tText("وحدة المدة")}
                    disabled={Boolean(editing?.is_system)}
                    value={form.unit}
                    onChange={(event) =>
                      setForm({ ...form, unit: event.target.value as DurationUnit })
                    }
                  >
                    <option value="minutes">{tText("دقائق")}</option>
                    <option value="hours">{tText("ساعات")}</option>
                    <option value="days">{tText("أيام")}</option>
                    <option value="weeks">{tText("أسابيع")}</option>
                  </select>
                </div>
                {/* {!editing?.is_system && (
                  <small className="muted">
                    {tText("تُحسب المدة بشكل متواصل من وقت تقديم الشكوى، لا كأيام دوام.")}
                  </small>
                )} */}
              </label>
              <label className="field-label full">
                <UiText source="وصف اختياري لمساعدة المواطن" />
                <textarea
                  className="field"
                  rows={3}
                  maxLength={4000}
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                />
              </label>
              <label className="field-label full">
                <UiText source="الهيئة أو المديرية المالكة للنوع" />
                <select
  className="field"
  required
  disabled={Boolean(editing?.is_system) || editingHasComplaints}
  value={form.directorate_id}
  onChange={(event) => setForm({ ...form, directorate_id: event.target.value })}
>
  <option value="">{tText("اختر الهيئة أو المديرية")}</option>
  {availableDirectorates.map((d) => (
    <option key={d.id} value={d.id}>
      {d.hierarchy_path ?? d.name}
    </option>
  ))}
</select>
              </label>
              <label className="row full">
                <input
                  type="checkbox"
                  checked={form.inherit_to_children}
                  onChange={(event) =>
                    setForm({ ...form, inherit_to_children: event.target.checked })
                  }
                />
                <UiText source="إتاحة هذا النوع للمديريات التابعة أيضًا" />
              </label>
            </div>
            {editing && (
              <label className="row">
                <input
                  type="checkbox"
                  disabled={editing.is_system}
                  checked={form.is_active}
                  onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
                />
                <UiText source="نشط ومتاح للمواطن" />
              </label>
            )}
            <AdminAlert text={save.message} isError={save.isError} />
            <div className="admin-dialog-footer">
              <button className="btn" disabled={save.busy}>
                {save.busy ? <UiText source="جارٍ الحفظ…" /> : <UiText source="حفظ" />}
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
