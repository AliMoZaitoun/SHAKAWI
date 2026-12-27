import { useI18n } from "../../../shared/i18n/I18n";

type Props = {
  enabled: boolean;
  onChange: (next: boolean) => void;
  busy: boolean;
  onSave: () => void;
};

export function IdentityCheckTab({ enabled, onChange, busy, onSave }: Props) {
  const { tText } = useI18n();

  return (
    <>
      <h3>{tText("التحقق الآلي من صورة الهوية")}</h3>
      <label className="row">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onChange(event.target.checked)}
        />{" "}
        {tText("تفعيل التحقق من صورة الهوية لهذه الهيئة")}
      </label>
      <p className="muted">
        {tText(
          "عند تعطيله تُقبل الصورة دون OCR. وعند تفعيله قد تظل النتيجة «غير مفحوصة» إذا لم تكن أداة OCR العربية مثبتة. الاختلاف يعلّم للمراجعة ولا يرفض الشكوى تلقائيًا.",
        )}
      </p>
      <button className="btn" type="button" disabled={busy} onClick={onSave}>
        {tText("حفظ إعداد التحقق")}
      </button>
    </>
  );
}
