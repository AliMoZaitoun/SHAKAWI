import { useState, type FormEvent } from "react";
import { api } from "../../shared/api/client";
import type { Language } from "../../shared/api/types";
import { useResource } from "../../shared/api/hooks";
import { useI18n } from "../../shared/i18n/I18n";
import { UiText } from "../../shared/i18n/UiText";
import { AdminAlert, AdminPage, useAdminSave } from "./AdminPage";
import { Modal } from "../../shared/ui/Modal";
import { TranslationExcel } from "./TranslationExcel";

export function LanguagesPanel() {
  const { lang, tText } = useI18n();
  const languages = useResource<Language[]>("/admin/languages", lang);
  const save = useAdminSave();
  const [form, setForm] = useState({
    code: "",
    name: "",
    direction: "ltr" as "ltr" | "rtl",
    is_active: true,
  });
  const [editing, setEditing] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [search, setSearch] = useState("");
  const filtered = (languages.data ?? []).filter((language) =>
    `${language.name} ${language.code}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );

  async function saveLanguage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = await save.run(() =>
      api(editing ? `/admin/languages/${editing}` : "/admin/languages", {
        method: editing ? "PUT" : "POST",
        body: editing
          ? { name: form.name, direction: form.direction, is_active: form.is_active }
          : form,
      }),
    );
    if (saved) {
      setEditorOpen(false);
      setEditing("");
      setForm({ code: "", name: "", direction: "ltr", is_active: true });
      await languages.refetch();
    }
  }

  return (
    <section className="languages-panel">
      <div className="row" style={{ justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <label className="field-label" style={{ flex: 1, maxWidth: 420 }}>
          <UiText source="بحث بالاسم أو الرمز" />
          <input
            className="field"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <button
          className="btn"
          type="button"
          onClick={() => {
            setEditing("");
            setForm({ code: "", name: "", direction: "ltr", is_active: true });
            setEditorOpen(true);
          }}
        >
          <UiText source="إضافة لغة" />
        </button>
      </div>
      {languages.isLoading ? (
        <div className="skeleton" />
      ) : languages.error ? (
        <div className="status error" role="alert">
          {tText("تعذر تحميل اللغات")}
          <button className="btn secondary" onClick={() => void languages.refetch()}>
            <UiText source="إعادة المحاولة" />
          </button>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {["الرمز", "الاسم", "الاتجاه", "الحالة", "الترجمات", "إجراء"].map((label) => (
                  <th key={label}>
                    <UiText source={label} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((language) => (
                <tr key={language.code}>
                  <td>{language.code}</td>
                  <td>{language.name}</td>
                  <td>{language.direction}</td>
                  <td>
                    <UiText source={language.is_active ? "مفعّلة" : "معطلة"} />
                  </td>
                  <td>
                    <TranslationExcel languageCode={language.code} />
                  </td>
                  <td>
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={() => {
                        setEditing(language.code);
                        setForm({
                          code: language.code,
                          name: language.name,
                          direction: language.direction,
                          is_active: Boolean(language.is_active),
                        });
                        setEditorOpen(true);
                      }}
                    >
                      <UiText source="تعديل" />
                    </button>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan={6} className="muted">
                    <UiText source="لا توجد لغات مطابقة للبحث." />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {editorOpen && (
        <Modal
          title={editing ? tText("تعديل اللغة") : tText("إضافة لغة")}
          onClose={() => setEditorOpen(false)}
        >
          <form className="form-grid" onSubmit={(event) => void saveLanguage(event)}>
            <label className="field-label">
              <UiText source="رمز اللغة" />
              <input
                className="field"
                required
                disabled={!!editing}
                value={form.code}
                onChange={(event) => setForm({ ...form, code: event.target.value })}
                placeholder="fr"
              />
            </label>
            <label className="field-label">
              <UiText source="الاسم" />
              <input
                className="field"
                required
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </label>
            <label className="field-label">
              <UiText source="الاتجاه" />
              <select
                className="field"
                value={form.direction}
                onChange={(event) =>
                  setForm({ ...form, direction: event.target.value as "rtl" | "ltr" })
                }
              >
                <option value="ltr">{tText("يسار إلى يمين")}</option>
                <option value="rtl">{tText("يمين إلى يسار")}</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              />{" "}
              <UiText source="مفعّلة" />
            </label>
            <button className="btn" disabled={save.busy}>
              <UiText source="حفظ اللغة" />
            </button>
          </form>
        </Modal>
      )}
      <p className="muted">
        {tText("تفضيل لغة الواجهة يُحفظ على هذا الجهاز فقط. تُدار ترجمات النظام من ملف Excel.")}
      </p>
      <AdminAlert text={save.message} isError={save.isError} />
    </section>
  );
}

export function LanguagesAdmin() {
  return (
    <AdminPage
      title="اللغات والترجمات"
      subtitle="أضف اللغات وحمّل قالب الترجمة لكل لغة من الصف نفسه."
    >
      <LanguagesPanel />
    </AdminPage>
  );
}
