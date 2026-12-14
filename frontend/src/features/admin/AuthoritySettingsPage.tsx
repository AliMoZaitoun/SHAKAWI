import { useEffect, useMemo, useState } from "react";
import { api, upload } from "../../shared/api/client";
import { downloadFile } from "../../shared/api/download";
import { useResource, useSession } from "../../shared/api/hooks";
import { DEFAULT_BRAND_COLORS } from "../../shared/branding/Branding";
import { hasGlobalPermission } from "../employee/permissions";
import { AdminAlert, AdminPage, useAdminSave } from "./AdminPage";

type Report = {
  schedule: "disabled" | "daily" | "every_3_days" | "weekly" | "monthly" | "quarterly";
  channel: "email" | "telegram";
  recipient: string;
  scope: "authority" | "authority_and_children";
  last_sent_at?: string | null;
};
type ReportSettings = Report & {
  enabled: boolean;
  last_sent_at?: string | null;
  last_status?: string;
};
type IdentityProfile = {
  id: string; name: string; colors: Record<keyof typeof DEFAULT_BRAND_COLORS, string>;
  logo_url: string | null; hero_image_url: string | null;
  has_custom_logo: boolean; has_custom_hero_image: boolean;
  hero_art_style: "flowing_lines" | "architectural" | "none"; hero_image_opacity: number;
};
type Settings = {
  directorate_id: number;
  auto_archive_months: number | null;
  auto_archive_days: number | null;
  report: ReportSettings;
  identity: { inherited_from: number; is_inherited: boolean; brand_name: string; brand_primary_color: string };
  upload_limits: { image: number; audio: number; video: number; document: number };
  identity_check_enabled: boolean;
  identity_profiles: IdentityProfile[];
  active_identity_profile_id: string;
};
type Directorate = { id: number; name: string; parent_id: number | null; hierarchy_path?: string };
type Tab = "files" | "archive" | "reports" | "identity" | "identity-check";
const MIB = 1024 * 1024;
const PROFILE_KEYS = Object.keys(DEFAULT_BRAND_COLORS) as (keyof typeof DEFAULT_BRAND_COLORS)[];
const TAB_LABELS: { id: Tab; label: string }[] = [
  { id: "files", label: "حدود الملفات" },
  { id: "archive", label: "الأرشفة الدورية" },
  { id: "reports", label: "التقارير الدورية" },
  { id: "identity", label: "هوية الموقع" },
  { id: "identity-check", label: "التحقق من الهوية" },
];
const COLOR_LABELS: Record<keyof typeof DEFAULT_BRAND_COLORS, string> = {
  brand_dark: "الداكن", brand_primary: "الرئيسي", brand_light: "الفاتح",
  brand_accent: "المميز", brand_gold: "الذهبي", brand_bg: "الخلفية",
  brand_card: "البطاقات", sidebar_item_bg: "خلفية القائمة",
};

export function AuthoritySettingsPage() {
  const list = useResource<Settings[]>("/admin/authority-settings");
  const dirs = useResource<Directorate[]>("/admin/employees/directorates");
  const session = useSession();
  const isSystem = hasGlobalPermission(session.data, "authority.settings.manage");
  const canBackup = hasGlobalPermission(session.data, "files.manage");
  const roots = useMemo(() => {
    const allowed = new Set((list.data ?? []).map((item) => item.directorate_id));
    return (dirs.data ?? []).filter((item) => !item.parent_id && allowed.has(item.id));
  }, [dirs.data, list.data]);
  const [selectedId, setSelectedId] = useState("");
  const [tab, setTab] = useState<Tab>("files");
  const [archiveDays, setArchiveDays] = useState("");
  const [limits, setLimits] = useState<Record<string, string>>({ image: "10", audio: "10", video: "10", document: "10" });
  const [report, setReport] = useState<Report>({ schedule: "disabled", channel: "email", recipient: "", scope: "authority" });
  const [identityCheck, setIdentityCheck] = useState(true);
  const [profiles, setProfiles] = useState<IdentityProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState("");
  const [error, setError] = useState("");
  const [assetBusy, setAssetBusy] = useState(false);
  const save = useAdminSave();
  const current = (list.data ?? []).find((item) => String(item.directorate_id) === selectedId);
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) ?? profiles[0];
  const activeProfilePersisted = !!current?.identity_profiles.some((profile) => profile.id === activeProfileId);
  const authorityName = roots.find((item) => String(item.id) === selectedId)?.hierarchy_path
    ?? roots.find((item) => String(item.id) === selectedId)?.name ?? `#${selectedId}`;

  useEffect(() => {
    if (roots.length && (!selectedId || !roots.some((item) => String(item.id) === selectedId))) {
      setSelectedId(String(roots[0].id));
    }
  }, [roots, selectedId]);
  useEffect(() => {
    if (!current) return;
    const archiveInterval = current.auto_archive_days
      ?? (current.auto_archive_months == null ? null : current.auto_archive_months * 30);
    setArchiveDays(archiveInterval == null ? "" : String(archiveInterval));
    setLimits(Object.fromEntries(Object.entries(current.upload_limits).map(([key, value]) => [key, String(value / MIB)])));
    setReport({
      schedule: current.report.enabled ? current.report.schedule : "disabled",
      channel: current.report.channel,
      recipient: current.report.recipient,
      scope: current.report.scope,
      last_sent_at: current.report.last_sent_at,
    });
    setIdentityCheck(current.identity_check_enabled);
    setProfiles(current.identity_profiles);
    setActiveProfileId(current.active_identity_profile_id);
  }, [current]);

  async function saveCurrent(extra: Record<string, unknown> = {}) {
    if (!current) return false;
    const upload_limits = Object.fromEntries(Object.entries(limits).map(([key, value]) => [key, Math.round(Number(value) * MIB)]));
    if (Object.values(limits).some((value) => !Number.isFinite(Number(value)) || Number(value) < 0.01 || Number(value) > 10)) {
      save.setMessage("أدخل حدًا بين 0.01 و10 ميبيبايت لكل فئة.");
      return false;
    }
    const reportEnabled = report.schedule !== "disabled";
    if (reportEnabled && report.channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(report.recipient.trim())) {
      save.setMessage("أدخل بريدًا إلكترونيًا صحيحًا لتفعيل إعداد التقرير.");
      return false;
    }
    if (reportEnabled && report.channel === "telegram" && !/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(report.recipient.trim())) {
      save.setMessage("أدخل رقم محادثة تلغرام أو اسم قناة يبدأ بـ @.");
      return false;
    }
    const ok = await save.run(() => api(`/admin/authority-settings/${current.directorate_id}`, {
      method: "PUT",
      body: {
        auto_archive_months: archiveDays === "30" ? 1 : archiveDays === "90" ? 3 : null,
        auto_archive_days: archiveDays ? Number(archiveDays) : null,
        report: { schedule: report.schedule, channel: report.channel, recipient: report.recipient, scope: report.scope, enabled: reportEnabled },
        upload_limits,
        identity_check_enabled: identityCheck,
        identity: { profiles, active_profile_id: activeProfileId },
        ...extra,
      },
    }));
    if (ok) await list.refetch();
    return ok;
  }

  function addIdentity() {
    if (!activeProfile) return;
    const id = `brand-${Date.now().toString(36)}`;
    const next: IdentityProfile & { source_profile_id: string } = {
      ...activeProfile, id, source_profile_id: activeProfile.id, name: "هوية جديدة",
      colors: { ...activeProfile.colors }, has_custom_logo: activeProfile.has_custom_logo,
      has_custom_hero_image: activeProfile.has_custom_hero_image,
    };
    setProfiles([...profiles, next]);
    setActiveProfileId(id);
  }

  function changeColor(key: keyof typeof DEFAULT_BRAND_COLORS, value: string) {
    setProfiles((items) => items.map((profile) => profile.id === activeProfileId
      ? { ...profile, colors: { ...profile.colors, [key]: value } }
      : profile));
  }

  async function uploadIdentityAsset(asset: "logo" | "hero-image", file: File) {
    if (!current || !activeProfile) return;
    setAssetBusy(true);
    setError("");
    try {
      if (!activeProfilePersisted) throw new Error("احفظ الهوية أولًا قبل رفع صورها.");
      const refreshed = await upload<Settings>(`/admin/authority-settings/${current.directorate_id}/identity/${activeProfile.id}/${asset}`, file);
      const uploadedProfile = refreshed.identity_profiles.find((profile) => profile.id === activeProfile.id);
      if (uploadedProfile) setProfiles((items) => items.map((profile) => profile.id === activeProfile.id ? { ...profile, logo_url: uploadedProfile.logo_url, hero_image_url: uploadedProfile.hero_image_url, has_custom_logo: uploadedProfile.has_custom_logo, has_custom_hero_image: uploadedProfile.has_custom_hero_image } : profile));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر رفع الصورة.");
    } finally {
      setAssetBusy(false);
    }
  }

  async function resetIdentityAsset(asset: "logo" | "hero-image") {
    if (!current || !activeProfile) return;
    setAssetBusy(true);
    setError("");
    try {
      const refreshed = await api<Settings>(`/admin/authority-settings/${current.directorate_id}/identity/${activeProfile.id}/${asset}`, { method: "DELETE" });
      const updatedProfile = refreshed.identity_profiles.find((profile) => profile.id === activeProfile.id);
      if (updatedProfile) setProfiles((items) => items.map((profile) => profile.id === activeProfile.id ? { ...profile, logo_url: updatedProfile.logo_url, hero_image_url: updatedProfile.hero_image_url, has_custom_logo: updatedProfile.has_custom_logo, has_custom_hero_image: updatedProfile.has_custom_hero_image } : profile));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إعادة الهوية الافتراضية.");
    } finally {
      setAssetBusy(false);
    }
  }

  async function simulate(path: string) {
    if (!current) return;
    setError("");
    try {
      const result = await api<Record<string, unknown>>(`/admin/authority-settings/${current.directorate_id}${path}`, { method: "POST" });
      setError(JSON.stringify(result, null, 1));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إكمال المحاكاة.");
    }
  }

  return (
    <AdminPage
      title="إعدادات الهيئة الرئيسية"
      subtitle="حدود الملفات والأرشفة والتقارير وهوية الموقع والتحقق من الهوية؛ الإعدادات ترثها الجهات التابعة."
      required="authority.settings.manage"
      globalOnly={false}
    >
      {isSystem && (
        <label className="field-label" style={{ maxWidth: 480, marginTop: 12 }}>
          اختر الهيئة الرئيسية لإدارة إعداداتها
          <select className="field" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
            <option value="">اختر هيئة</option>
            {roots.map((item) => <option key={item.id} value={item.id}>{item.hierarchy_path ?? item.name}</option>)}
          </select>
        </label>
      )}
      {canBackup && (
        <div className="row" style={{ justifyContent: "flex-end", margin: "12px 0" }}>
          <button className="btn secondary" type="button" onClick={() => downloadFile("/admin/backup.zip", "backup.zip").catch((cause) => setError(String(cause.message)))}>
            تنزيل نسخة احتياطية محمية
          </button>
        </div>
      )}
      {list.isLoading || dirs.isLoading ? <div className="skeleton" /> : list.error || dirs.error ? (
        <div className="status error" role="alert">تعذر تحميل إعدادات الهيئة. <button className="btn secondary" type="button" onClick={() => void list.refetch()}>إعادة المحاولة</button></div>
      ) : !current ? <div className="status info">لا توجد هيئة رئيسية ضمن صلاحيات هذا الحساب.</div> : (
        <>
          <h2>{authorityName}</h2>
          <div role="tablist" aria-label="تبويبات إعدادات الهيئة" className="row" style={{ gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
            {TAB_LABELS.map((item) => (
              <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? "btn" : "btn secondary"} onClick={() => setTab(item.id)}>{item.label}</button>
            ))}
          </div>
          <section className="panel" role="tabpanel">
            {tab === "files" && (
              <>
                <h3>حجم الرفع حسب فئة الملف</h3>
                <p className="muted">حد واحد لكل فئة: صور، صوت، فيديو، ومستندات بصيغ آمنة شائعة. الحد الأعلى للنظام 10 ميبيبايت.</p>
                <div className="form-grid">
                  {[["image", "الصور"], ["audio", "الصوت"], ["video", "الفيديو"], ["document", "المستندات"]].map(([key, label]) => (
                    <label className="field-label" key={key}>{label} (ميبيبايت)
                      <input className="field" type="number" min="0.01" max="10" step="0.01" value={limits[key] ?? ""} onChange={(event) => setLimits({ ...limits, [key]: event.target.value })} />
                    </label>
                  ))}
                </div>
                <button className="btn" type="button" disabled={save.busy} onClick={() => void saveCurrent()}>حفظ حدود الملفات</button>
              </>
            )}
            {tab === "archive" && (
              <>
                <h3>الأرشفة الدورية للشكاوى</h3>
                <label className="field-label" style={{ maxWidth: 360, marginTop: 12 }}>أرشفة الشكوى بعد إغلاقها
                  <select className="field" value={archiveDays} onChange={(event) => setArchiveDays(event.target.value)}>
                    <option value="">معطلة</option><option value="7">بعد أسبوع</option><option value="30">بعد شهر</option><option value="90">بعد ثلاثة أشهر</option>
                  </select>
                </label>
                <p className="muted">تُؤرشف الشكاوى المغلقة التي تجاوزت المدة، ولا تُحذف. يعمل الفحص المجدول يوميًا.</p>
                <button className="btn" type="button" disabled={save.busy} onClick={() => void saveCurrent()}>حفظ الإعداد</button>
              </>
            )}
            {tab === "reports" && (
              <>
                <h3>إعداد التقرير الدوري للشكاوى</h3>
                <div className="form-grid" style={{ marginTop: 12 }}>
                  <label className="field-label">تكرار التقرير
                    <select className="field" value={report.schedule} onChange={(event) => setReport({ ...report, schedule: event.target.value as Report["schedule"] })}>
                      <option value="disabled">معطل</option><option value="daily">يوميًا</option><option value="every_3_days">كل 3 أيام</option>
                      <option value="weekly">أسبوعيًا</option><option value="monthly">شهريًا</option>
                      <option value="quarterly">كل ثلاثة أشهر</option>
                    </select>
                  </label>
                  <label className="field-label">الوسيلة
                    <select className="field" value={report.channel} onChange={(event) => setReport({ ...report, channel: event.target.value as Report["channel"] })}>
                      <option value="email">البريد الإلكتروني</option><option value="telegram">تلغرام</option>
                    </select>
                  </label>
                  <label className="field-label">{report.channel === "email" ? "البريد الإلكتروني للمستلم" : "رقم محادثة تلغرام أو اسم القناة"}
                    <input
                      className="field"
                      type={report.channel === "email" ? "email" : "text"}
                      required={report.schedule !== "disabled"}
                      placeholder={report.channel === "telegram" ? "-1001234567890 أو @channel" : undefined}
                      value={report.recipient}
                      onChange={(event) => setReport({ ...report, recipient: event.target.value })}
                    />
                  </label>
                  <label className="field-label">نطاق التقرير
                    <select className="field" value={report.scope} onChange={(event) => setReport({ ...report, scope: event.target.value as Report["scope"] })}>
                      <option value="authority">الهيئة الرئيسية فقط</option><option value="authority_and_children">الهيئة والجهات التابعة</option>
                    </select>
                  </label>
                </div>
                <p className="status info">
                  {report.channel === "telegram"
                    ? "يرسل النظام ملف PDF دوريًا إلى المستلم عند تفعيل التقرير، باستخدام BOT_TOKEN المضبوط على الخادم. يجب أن يكون البوت قادرًا على مراسلة المستخدم أو القناة."
                    : "يُحفظ إعداد البريد، لكن الإرسال الفعلي عبر البريد غير مفعّل حتى إعداد مزود بريد. زر المحاكاة لا يرسل."}
                </p>
                {report.last_sent_at && <p className="muted">آخر تقرير مرسل: {new Date(report.last_sent_at).toLocaleString()}</p>}
                <div className="row" style={{ gap: 8 }}><button className="btn" type="button" disabled={save.busy} onClick={() => void saveCurrent()}>حفظ التقرير</button><button className="btn secondary" type="button" onClick={() => void simulate("/report/simulate")}>محاكاة التقرير</button></div>
              </>
            )}
            {tab === "identity" && (
              <>
                <h3>الهويات البصرية للهيئة</h3>
                <p className="muted">الهوية الحالية محفوظة كافتراضية. أضف هويات تشمل الألوان والشعار وصورة الصفحة الرئيسية ونمطها، ثم اختر الهوية النشطة لهذه الهيئة.</p>
                <label className="field-label" style={{ maxWidth: 420 }}>الهوية النشطة
                  <select className="field" value={activeProfileId} onChange={(event) => setActiveProfileId(event.target.value)}>
                    {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                  </select>
                </label>
                {activeProfile && <>
                  <label className="field-label" style={{ maxWidth: 420, marginTop: 10 }}>اسم الهوية
                    <input className="field" minLength={2} maxLength={60} value={activeProfile.name} onChange={(event) => setProfiles(profiles.map((profile) => profile.id === activeProfileId ? { ...profile, name: event.target.value } : profile))} />
                  </label>
                  <div className="form-grid" style={{ marginTop: 12 }}>
                    {PROFILE_KEYS.map((key) => <label className="field-label" key={key}>{COLOR_LABELS[key]} <input className="field" type="color" value={activeProfile.colors[key]} onChange={(event) => changeColor(key, event.target.value)} /></label>)}
                  </div>
                  <div className="form-grid" style={{ marginTop: 12 }}>
                    <label className="field-label">شعار هذه الهوية
                      {activeProfile.logo_url && <img src={activeProfile.logo_url} alt="شعار الهوية" style={{ display: "block", maxWidth: 160, maxHeight: 100, objectFit: "contain", margin: "8px 0" }} />}
                      <input className="field" type="file" accept="image/png,image/jpeg,image/webp" disabled={assetBusy || !activeProfilePersisted} onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadIdentityAsset("logo", file); event.target.value = ""; }} />
                      {activeProfile.has_custom_logo && <button className="btn secondary" type="button" disabled={assetBusy} onClick={() => void resetIdentityAsset("logo")}>استخدام الشعار الافتراضي</button>}
                    </label>
                    <label className="field-label">صورة الصفحة الرئيسية لهذه الهوية
                      {activeProfile.hero_image_url && <img src={activeProfile.hero_image_url} alt="صورة الهوية" style={{ display: "block", maxWidth: 240, maxHeight: 110, objectFit: "cover", margin: "8px 0" }} />}
                      <input className="field" type="file" accept="image/png,image/jpeg,image/webp" disabled={assetBusy || !activeProfilePersisted} onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadIdentityAsset("hero-image", file); event.target.value = ""; }} />
                      {activeProfile.has_custom_hero_image && <button className="btn secondary" type="button" disabled={assetBusy} onClick={() => void resetIdentityAsset("hero-image")}>استخدام الصورة الافتراضية</button>}
                    </label>
                    <label className="field-label">نمط زخرفة الصفحة الرئيسية
                      <select className="field" value={activeProfile.hero_art_style} onChange={(event) => setProfiles(profiles.map((profile) => profile.id === activeProfileId ? { ...profile, hero_art_style: event.target.value as IdentityProfile["hero_art_style"] } : profile))}>
                        <option value="flowing_lines">خطوط منحنية</option><option value="architectural">معماري</option><option value="none">بلا زخرفة</option>
                      </select>
                    </label>
                    <label className="field-label">شفافية صورة الصفحة الرئيسية ({activeProfile.hero_image_opacity}٪)
                      <input className="field" type="range" min="0" max="100" value={activeProfile.hero_image_opacity} onChange={(event) => setProfiles(profiles.map((profile) => profile.id === activeProfileId ? { ...profile, hero_image_opacity: Number(event.target.value) } : profile))} />
                    </label>
                  </div>
                </>}
                {!activeProfilePersisted && <p className="muted">احفظ الهوية الجديدة أولًا لتفعيل رفع الشعار وصورة الصفحة الرئيسية.</p>}
                <div className="row" style={{ gap: 8, marginTop: 12 }}><button className="btn secondary" type="button" disabled={profiles.length >= 20} onClick={addIdentity}>إضافة هوية من الحالية</button><button className="btn" type="button" disabled={save.busy || assetBusy || !activeProfileId} onClick={() => void saveCurrent()}>حفظ واختيار هذه الهوية</button></div>
              </>
            )}
            {tab === "identity-check" && (
              <>
                <h3>التحقق الآلي من صورة الهوية</h3>
                <label className="row"><input type="checkbox" checked={identityCheck} onChange={(event) => setIdentityCheck(event.target.checked)} /> تفعيل التحقق من صورة الهوية لهذه الهيئة</label>
                <p className="muted">عند تعطيله تُقبل الصورة دون OCR. وعند تفعيله قد تظل النتيجة «غير مفحوصة» إذا لم تكن أداة OCR العربية مثبتة. الاختلاف يعلّم للمراجعة ولا يرفض الشكوى تلقائيًا.</p>
                <button className="btn" type="button" disabled={save.busy} onClick={() => void saveCurrent()}>حفظ إعداد التحقق</button>
              </>
            )}
          </section>
          <AdminAlert text={save.message || error} isError={save.isError || !!error} />
        </>
      )}
    </AdminPage>
  );
}