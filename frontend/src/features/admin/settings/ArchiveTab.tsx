import { useI18n } from "../../../shared/i18n/I18n";

type Props = {
  archiveDays: string;
  onChange: (next: string) => void;
  busy: boolean;
  onSave: () => void;
};

export function ArchiveTab({ archiveDays, onChange, busy, onSave }: Props) {
  const { tText } = useI18n();

  return (
    <>
      <h3>{tText("الأرشفة الدورية للشكاوى")}</h3>
      <label className="field-label" style={{ maxWidth: 360, marginTop: 12 }}>
        {tText("أرشفة الشكوى بعد إغلاقها")}
        <select
          className="field"
          value={archiveDays}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{tText("معطلة")}</option>
          <option value="7">{tText("بعد أسبوع")}</option>
          <option value="30">{tText("بعد شهر")}</option>
          <option value="90">{tText("بعد ثلاثة أشهر")}</option>
        </select>
      </label>
      <p className="muted">
        {tText("تُؤرشف الشكاوى المغلقة التي تجاوزت المدة، ولا تُحذف. يعمل الفحص المجدول يوميًا.")}
      </p>
      <button className="btn" type="button" disabled={busy} onClick={onSave}>
        {tText("حفظ الإعداد")}
      </button>
    </>
  );
}
