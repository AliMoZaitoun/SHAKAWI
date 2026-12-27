import { useI18n } from "../../../shared/i18n/I18n";

type Props = {
  limits: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  busy: boolean;
  onSave: () => void;
};

const FILE_CATEGORIES: [string, string][] = [
  ["image", "الصور"],
  ["audio", "الصوت"],
  ["video", "الفيديو"],
  ["document", "المستندات"],
];

export function FilesTab({ limits, onChange, busy, onSave }: Props) {
  const { tText } = useI18n();

  return (
    <>
      <h3>{tText("حجم الرفع حسب فئة الملف")}</h3>
      <p className="muted">
        {tText(
          "حد واحد لكل فئة: صور، صوت، فيديو، ومستندات بصيغ آمنة شائعة. الحد الأعلى للنظام 10 ميغابايت.",
        )}
      </p>
      <div className="form-grid">
        {FILE_CATEGORIES.map(([key, label]) => (
          <label className="field-label" key={key}>
            {tText(label)} ({tText("ميغابايت")})
            <input
              className="field"
              type="number"
              min="0.01"
              max="10"
              step="0.01"
              value={limits[key] ?? ""}
              onChange={(event) => onChange({ ...limits, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <button className="btn" type="button" disabled={busy} onClick={onSave}>
        {tText("حفظ حدود الملفات")}
      </button>
    </>
  );
}
