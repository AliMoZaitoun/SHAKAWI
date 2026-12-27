import { useI18n } from "../../../shared/i18n/I18n";
import { COLOR_LABELS, PROFILE_KEYS, type IdentityProfile } from "./authoritySettings.types";
import { DEFAULT_BRAND_COLORS } from "../../../shared/branding/Branding";

type Props = {
  profiles: IdentityProfile[];
  activeProfileId: string;
  activeProfile?: IdentityProfile;
  activeProfilePersisted: boolean;
  busy: boolean;
  assetBusy: boolean;
  onSelectProfile: (id: string) => void;
  onUpdateProfiles: (next: IdentityProfile[]) => void;
  onChangeColor: (key: keyof typeof DEFAULT_BRAND_COLORS, value: string) => void;
  onAddIdentity: () => void;
  onUploadAsset: (asset: "logo" | "hero-image", file: File) => void;
  onResetAsset: (asset: "logo" | "hero-image") => void;
  onSave: () => void;
};

export function IdentityTab({
  profiles,
  activeProfileId,
  activeProfile,
  activeProfilePersisted,
  busy,
  assetBusy,
  onSelectProfile,
  onUpdateProfiles,
  onChangeColor,
  onAddIdentity,
  onUploadAsset,
  onResetAsset,
  onSave,
}: Props) {
  const { tText } = useI18n();

  return (
    <>
      <h3>{tText("الهويات البصرية للهيئة")}</h3>
      <p className="muted">
        {tText(
          "الهوية الحالية محفوظة كافتراضية. أضف هويات تشمل الألوان والشعار وصورة الصفحة الرئيسية ونمطها، ثم اختر الهوية النشطة لهذه الهيئة.",
        )}
      </p>
      <label className="field-label" style={{ maxWidth: 420 }}>
        {tText("الهوية النشطة")}
        <select
          className="field"
          value={activeProfileId}
          onChange={(event) => onSelectProfile(event.target.value)}
        >
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
      </label>
      {activeProfile && (
        <>
          <label className="field-label" style={{ maxWidth: 420, marginTop: 10 }}>
            {tText("اسم الهوية")}
            <input
              className="field"
              minLength={2}
              maxLength={60}
              value={activeProfile.name}
              onChange={(event) =>
                onUpdateProfiles(
                  profiles.map((profile) =>
                    profile.id === activeProfileId
                      ? { ...profile, name: event.target.value }
                      : profile,
                  ),
                )
              }
            />
          </label>
          <div className="form-grid" style={{ marginTop: 12 }}>
            {PROFILE_KEYS.map((key) => (
              <label className="field-label" key={key}>
                {tText(COLOR_LABELS[key])}{" "}
                <input
                  className="field"
                  type="color"
                  value={activeProfile.colors[key]}
                  onChange={(event) => onChangeColor(key, event.target.value)}
                />
              </label>
            ))}
          </div>
          <div className="form-grid" style={{ marginTop: 12 }}>
            <label className="field-label">
              {tText("شعار هذه الهوية")}
              {activeProfile.logo_url && (
                <img
                  src={activeProfile.logo_url}
                  alt={tText("شعار الهوية")}
                  style={{
                    display: "block",
                    maxWidth: 160,
                    maxHeight: 100,
                    objectFit: "contain",
                    margin: "8px 0",
                  }}
                />
              )}
              <input
                className="field"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={assetBusy || !activeProfilePersisted}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onUploadAsset("logo", file);
                  event.target.value = "";
                }}
              />
              {activeProfile.has_custom_logo && (
                <button
                  className="btn secondary"
                  type="button"
                  disabled={assetBusy}
                  onClick={() => onResetAsset("logo")}
                >
                  {tText("استخدام الشعار الافتراضي")}
                </button>
              )}
            </label>
            <label className="field-label">
              {tText("صورة الصفحة الرئيسية لهذه الهوية")}
              {activeProfile.hero_image_url && (
                <img
                  src={activeProfile.hero_image_url}
                  alt={tText("صورة الهوية")}
                  style={{
                    display: "block",
                    maxWidth: 240,
                    maxHeight: 110,
                    objectFit: "cover",
                    margin: "8px 0",
                  }}
                />
              )}
              <input
                className="field"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={assetBusy || !activeProfilePersisted}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onUploadAsset("hero-image", file);
                  event.target.value = "";
                }}
              />
              {activeProfile.has_custom_hero_image && (
                <button
                  className="btn secondary"
                  type="button"
                  disabled={assetBusy}
                  onClick={() => onResetAsset("hero-image")}
                >
                  {tText("استخدام الصورة الافتراضية")}
                </button>
              )}
            </label>
            <label className="field-label">
              {tText("نمط زخرفة الصفحة الرئيسية")}
              <select
                className="field"
                value={activeProfile.hero_art_style}
                onChange={(event) =>
                  onUpdateProfiles(
                    profiles.map((profile) =>
                      profile.id === activeProfileId
                        ? {
                            ...profile,
                            hero_art_style: event.target.value as IdentityProfile["hero_art_style"],
                          }
                        : profile,
                    ),
                  )
                }
              >
                <option value="flowing_lines">{tText("خطوط منحنية")}</option>
                <option value="architectural">{tText("معماري")}</option>
                <option value="none">{tText("بلا زخرفة")}</option>
              </select>
            </label>
            <label className="field-label">
              {tText("شفافية صورة الصفحة الرئيسية")} ({activeProfile.hero_image_opacity}%)
              <input
                className="field"
                type="range"
                min="0"
                max="100"
                value={activeProfile.hero_image_opacity}
                onChange={(event) =>
                  onUpdateProfiles(
                    profiles.map((profile) =>
                      profile.id === activeProfileId
                        ? { ...profile, hero_image_opacity: Number(event.target.value) }
                        : profile,
                    ),
                  )
                }
              />
            </label>
          </div>
        </>
      )}
      {!activeProfilePersisted && (
        <p className="muted">
          {tText("احفظ الهوية الجديدة أولًا لتفعيل رفع الشعار وصورة الصفحة الرئيسية.")}
        </p>
      )}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button
          className="btn secondary"
          type="button"
          disabled={profiles.length >= 20}
          onClick={onAddIdentity}
        >
          {tText("إضافة هوية من الحالية")}
        </button>
        <button
          className="btn"
          type="button"
          disabled={busy || assetBusy || !activeProfileId}
          onClick={onSave}
        >
          {tText("حفظ واختيار هذه الهوية")}
        </button>
      </div>
    </>
  );
}
