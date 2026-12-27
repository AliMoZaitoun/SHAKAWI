import { useI18n } from "../../../shared/i18n/I18n";
import type { Report } from "./authoritySettings.types";

type Props = {
  report: Report;
  onChange: (next: Report) => void;
  busy: boolean;
  onSave: () => void;
  onSimulate: () => void;
};

export function ReportsTab({ report, onChange, busy, onSave, onSimulate }: Props) {
  const { lang, tText } = useI18n();

  return (
    <>
      <h3>{tText("إعداد التقرير الدوري للشكاوى")}</h3>
      <div className="form-grid" style={{ marginTop: 12 }}>
        <label className="field-label">
          {tText("تكرار التقرير")}
          <select
            className="field"
            value={report.schedule}
            onChange={(event) =>
              onChange({ ...report, schedule: event.target.value as Report["schedule"] })
            }
          >
            <option value="disabled">{tText("معطل")}</option>
            <option value="daily">{tText("يوميًا")}</option>
            <option value="every_3_days">{tText("كل 3 أيام")}</option>
            <option value="weekly">{tText("أسبوعيًا")}</option>
            <option value="monthly">{tText("شهريًا")}</option>
            <option value="quarterly">{tText("كل ثلاثة أشهر")}</option>
          </select>
        </label>
        <label className="field-label">
          {tText("الوسيلة")}
          <select
            className="field"
            value={report.channel}
            onChange={(event) =>
              onChange({ ...report, channel: event.target.value as Report["channel"] })
            }
          >
            <option value="email">{tText("البريد الإلكتروني")}</option>
            <option value="telegram">{tText("تلغرام")}</option>
          </select>
        </label>
        <label className="field-label">
          {report.channel === "email"
            ? tText("البريد الإلكتروني للمستلم")
            : tText("رقم محادثة تلغرام أو اسم القناة")}
          <input
            className="field"
            type={report.channel === "email" ? "email" : "text"}
            required={report.schedule !== "disabled"}
            placeholder={
              report.channel === "telegram" ? tText("-1001234567890 أو @channel") : undefined
            }
            value={report.recipient}
            onChange={(event) => onChange({ ...report, recipient: event.target.value })}
          />
        </label>
        <label className="field-label">
          {tText("نطاق التقرير")}
          <select
            className="field"
            value={report.scope}
            onChange={(event) =>
              onChange({ ...report, scope: event.target.value as Report["scope"] })
            }
          >
            <option value="authority">{tText("الهيئة الرئيسية فقط")}</option>
            <option value="authority_and_children">{tText("الهيئة والجهات التابعة")}</option>
          </select>
        </label>
      </div>
      <p className="status info">
        {report.channel === "telegram"
          ? tText(
              "يرسل النظام ملف PDF دوريًا إلى المستلم عند تفعيل التقرير، باستخدام BOT_TOKEN المضبوط على الخادم. يجب أن يكون البوت قادرًا على مراسلة المستخدم أو القناة.",
            )
          : tText(
              "يُحفظ إعداد البريد، لكن الإرسال الفعلي عبر البريد غير مفعّل حتى إعداد مزود بريد. زر المحاكاة لا يرسل.",
            )}
      </p>
      {report.last_sent_at && (
        <p className="muted">
          {tText("آخر تقرير مرسل")}: {new Date(report.last_sent_at).toLocaleString(lang)}
        </p>
      )}
      <div className="row" style={{ gap: 8 }}>
        <button className="btn" type="button" disabled={busy} onClick={onSave}>
          {tText("حفظ التقرير")}
        </button>
        <button className="btn secondary" type="button" onClick={onSimulate}>
          {tText("محاكاة التقرير")}
        </button>
      </div>
    </>
  );
}
