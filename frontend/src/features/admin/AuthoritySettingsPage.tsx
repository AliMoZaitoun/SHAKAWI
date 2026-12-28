import { useEffect, useMemo, useRef, useState } from "react";
import { api, upload } from "../../shared/api/client";
import { downloadFile } from "../../shared/api/download";
import { useResource, useSession } from "../../shared/api/hooks";
import { DEFAULT_BRAND_COLORS } from "../../shared/branding/Branding";
import { useI18n } from "../../shared/i18n/I18n";
import { useConfirm } from "../../shared/ui/ConfirmDialog";
import { hasGlobalPermission } from "../employee/permissions";
import { AdminAlert, AdminPage, useAdminSave } from "./AdminPage";
import { ArchiveTab } from "./settings/ArchiveTab";
import {
  MIB,
  TAB_LABELS,
  type AuthoritySettings,
  type Directorate,
  type IdentityProfile,
  type Report,
  type Tab,
} from "./settings/authoritySettings.types";
import { FilesTab } from "./settings/FilesTab";
import { IdentityCheckTab } from "./settings/IdentityCheckTab";
import { IdentityTab } from "./settings/IdentityTab";
import { ReportsTab } from "./settings/ReportsTab";

function buildSavedPayload(record: AuthoritySettings) {
  const archiveInterval =
    record.auto_archive_days ??
    (record.auto_archive_months == null ? null : record.auto_archive_months * 30);

  return {
    auto_archive_months: archiveInterval === 30 ? 1 : archiveInterval === 90 ? 3 : null,
    auto_archive_days: archiveInterval,
    report: {
      schedule: record.report.enabled ? record.report.schedule : "disabled",
      channel: record.report.channel,
      recipient: record.report.recipient,
      scope: record.report.scope,
      enabled: record.report.enabled,
    },
    upload_limits: record.upload_limits,
    identity_check_enabled: record.identity_check_enabled,
    identity: {
      profiles: record.identity_profiles,
      active_profile_id: record.active_identity_profile_id,
    },
  };
}

export function AuthoritySettingsPage() {
  const { lang, tText } = useI18n();
  const { confirm } = useConfirm();
  const list = useResource<AuthoritySettings[]>("/admin/authority-settings");
  const dirs = useResource<Directorate[]>("/admin/employees/directorates", lang);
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
  const [limits, setLimits] = useState<Record<string, string>>({
    image: "10",
    audio: "10",
    video: "10",
    document: "10",
  });
  const [report, setReport] = useState<Report>({
    schedule: "disabled",
    channel: "email",
    recipient: "",
    scope: "authority",
  });
  const [identityCheck, setIdentityCheck] = useState(true);
  const [profiles, setProfiles] = useState<IdentityProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState("");
  const [error, setError] = useState("");
  const [assetBusy, setAssetBusy] = useState(false);
  const save = useAdminSave();

  const skipSyncSectionsRef = useRef<Set<Tab>>(new Set());
  const lastAuthorityIdRef = useRef<number | null>(null);

  const current = (list.data ?? []).find((item) => String(item.directorate_id) === selectedId);
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) ?? profiles[0];
  const activeProfilePersisted = !!current?.identity_profiles.some(
    (profile) => profile.id === activeProfileId,
  );
  const authorityName =
    roots.find((item) => String(item.id) === selectedId)?.hierarchy_path ??
    roots.find((item) => String(item.id) === selectedId)?.name ??
    `#${selectedId}`;

  useEffect(() => {
    if (roots.length && (!selectedId || !roots.some((item) => String(item.id) === selectedId))) {
      setSelectedId(String(roots[0].id));
    }
  }, [roots, selectedId]);

  useEffect(() => {
    if (!current) return;

    const switchedAuthority = lastAuthorityIdRef.current !== current.directorate_id;
    lastAuthorityIdRef.current = current.directorate_id;
    const keep = switchedAuthority ? new Set<Tab>() : skipSyncSectionsRef.current;

    if (!keep.has("archive")) {
      const archiveInterval =
        current.auto_archive_days ??
        (current.auto_archive_months == null ? null : current.auto_archive_months * 30);
      setArchiveDays(archiveInterval == null ? "" : String(archiveInterval));
    }
    if (!keep.has("files")) {
      setLimits(
        Object.fromEntries(
          Object.entries(current.upload_limits).map(([key, value]) => [key, String(value / MIB)]),
        ),
      );
    }
    if (!keep.has("reports")) {
      setReport({
        schedule: current.report.enabled ? current.report.schedule : "disabled",
        channel: current.report.channel,
        recipient: current.report.recipient,
        scope: current.report.scope,
        last_sent_at: current.report.last_sent_at,
      });
    }
    if (!keep.has("identity-check")) {
      setIdentityCheck(current.identity_check_enabled);
    }
    if (!keep.has("identity")) {
      setProfiles(current.identity_profiles);
      setActiveProfileId(current.active_identity_profile_id);
    }

    skipSyncSectionsRef.current = new Set();
  }, [current]);

  const dirtyTabs = useMemo<Tab[]>(() => {
    if (!current) return [];
    const dirty: Tab[] = [];

    const savedLimits = Object.fromEntries(
      Object.entries(current.upload_limits).map(([k, v]) => [k, String(v / MIB)]),
    );
    const limitKeys = Array.from(new Set([...Object.keys(savedLimits), ...Object.keys(limits)]));
    if (limitKeys.some((key) => limits[key] !== savedLimits[key])) {
      dirty.push("files");
    }

    const savedArchive =
      current.auto_archive_days ??
      (current.auto_archive_months == null ? null : current.auto_archive_months * 30);
    if ((savedArchive == null ? "" : String(savedArchive)) !== archiveDays) {
      dirty.push("archive");
    }

    const savedSchedule = current.report.enabled ? current.report.schedule : "disabled";
    if (
      savedSchedule !== report.schedule ||
      current.report.channel !== report.channel ||
      current.report.recipient !== report.recipient ||
      current.report.scope !== report.scope
    ) {
      dirty.push("reports");
    }

    if (
      activeProfileId !== current.active_identity_profile_id ||
      JSON.stringify(profiles) !== JSON.stringify(current.identity_profiles)
    ) {
      dirty.push("identity");
    }

    if (identityCheck !== current.identity_check_enabled) {
      dirty.push("identity-check");
    }

    return dirty;
  }, [current, limits, archiveDays, report, profiles, activeProfileId, identityCheck]);

  async function saveSection(section: Tab | "all", extra: Record<string, unknown> = {}) {
    if (!current) return false;
    const payload = buildSavedPayload(current);
    const shouldInclude = (target: Tab) => section === "all" || section === target;

    if (shouldInclude("files")) {
      if (
        Object.values(limits).some(
          (value) => !Number.isFinite(Number(value)) || Number(value) < 0.01 || Number(value) > 10,
        )
      ) {
        save.setMessage(tText("أدخل حدًا بين 0.01 و10 ميغابايت لكل فئة."));
        return false;
      }
      payload.upload_limits = {
        image: Math.round(Number(limits.image) * MIB),
        audio: Math.round(Number(limits.audio) * MIB),
        video: Math.round(Number(limits.video) * MIB),
        document: Math.round(Number(limits.document) * MIB),
      };
    }

    if (shouldInclude("archive")) {
      payload.auto_archive_months = archiveDays === "30" ? 1 : archiveDays === "90" ? 3 : null;
      payload.auto_archive_days = archiveDays ? Number(archiveDays) : null;
    }

    if (shouldInclude("reports")) {
      const reportEnabled = report.schedule !== "disabled";
      if (
        reportEnabled &&
        report.channel === "email" &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(report.recipient.trim())
      ) {
        save.setMessage(tText("أدخل بريدًا إلكترونيًا صحيحًا لتفعيل إعداد التقرير."));
        return false;
      }
      if (
        reportEnabled &&
        report.channel === "telegram" &&
        !/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(report.recipient.trim())
      ) {
        save.setMessage(tText("أدخل رقم محادثة تلغرام أو اسم قناة يبدأ بـ @."));
        return false;
      }
      payload.report = {
        schedule: report.schedule,
        channel: report.channel,
        recipient: report.recipient,
        scope: report.scope,
        enabled: reportEnabled,
      };
    }

    if (shouldInclude("identity")) {
      payload.identity = { profiles, active_profile_id: activeProfileId };
    }

    if (shouldInclude("identity-check")) {
      payload.identity_check_enabled = identityCheck;
    }

    const ok = await save.run(() =>
      api(`/admin/authority-settings/${current.directorate_id}`, {
        method: "PUT",
        body: {
          ...payload,
          ...extra,
        },
      }),
    );

    if (ok) {
      const remainingDirty = section === "all" ? [] : dirtyTabs.filter((t) => t !== section);
      skipSyncSectionsRef.current = new Set(remainingDirty);
      await list.refetch();

      if (section !== "all" && remainingDirty.length > 0) {
        const names = remainingDirty
          .map((id) => TAB_LABELS.find((item) => item.id === id)?.label ?? id)
          .map((lbl) => tText(lbl))
          .join("، ");
        const saveRest = await confirm({
          variant: "warning",
          title: lang === "en" ? "Unsaved changes in other tabs" : "تغييرات غير محفوظة",
          message:
            lang === "en"
              ? `This section was saved. You still have unsaved changes in: ${names}. Save them now?`
              : `تم حفظ هذا القسم. لديك تغييرات غير محفوظة في: ${names}. هل تريد حفظها الآن؟`,
          confirmText: lang === "en" ? "Save all now" : "حفظ الكل الآن",
          cancelText: lang === "en" ? "Later" : "لاحقاً",
        });
        if (saveRest) {
          await saveSection("all");
        }
      }
    }
    return ok;
  }

  function addIdentity() {
    if (!activeProfile) return;
    const id = `brand-${Date.now().toString(36)}`;
    const next: IdentityProfile & { source_profile_id: string } = {
      ...activeProfile,
      id,
      source_profile_id: activeProfile.id,
      name: tText("هوية جديدة"),
      colors: { ...activeProfile.colors },
      has_custom_logo: activeProfile.has_custom_logo,
      has_custom_hero_image: activeProfile.has_custom_hero_image,
    };
    setProfiles([...profiles, next]);
    setActiveProfileId(id);
  }

  function changeColor(key: keyof typeof DEFAULT_BRAND_COLORS, value: string) {
    setProfiles((items) =>
      items.map((profile) =>
        profile.id === activeProfileId
          ? { ...profile, colors: { ...profile.colors, [key]: value } }
          : profile,
      ),
    );
  }

  async function uploadIdentityAsset(asset: "logo" | "hero-image", file: File) {
    if (!current || !activeProfile) return;
    setAssetBusy(true);
    setError("");
    try {
      if (!activeProfilePersisted) throw new Error(tText("احفظ الهوية أولًا قبل رفع صورها."));
      const refreshed = await upload<AuthoritySettings>(
        `/admin/authority-settings/${current.directorate_id}/identity/${activeProfile.id}/${asset}`,
        file,
      );
      const uploadedProfile = refreshed.identity_profiles.find(
        (profile) => profile.id === activeProfile.id,
      );
      if (uploadedProfile) {
        setProfiles((items) =>
          items.map((profile) =>
            profile.id === activeProfile.id
              ? {
                  ...profile,
                  logo_url: uploadedProfile.logo_url,
                  hero_image_url: uploadedProfile.hero_image_url,
                  has_custom_logo: uploadedProfile.has_custom_logo,
                  has_custom_hero_image: uploadedProfile.has_custom_hero_image,
                }
              : profile,
          ),
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText("تعذر رفع الصورة."));
    } finally {
      setAssetBusy(false);
    }
  }

  async function resetIdentityAsset(asset: "logo" | "hero-image") {
    if (!current || !activeProfile) return;
    setAssetBusy(true);
    setError("");
    try {
      const refreshed = await api<AuthoritySettings>(
        `/admin/authority-settings/${current.directorate_id}/identity/${activeProfile.id}/${asset}`,
        { method: "DELETE" },
      );
      const updatedProfile = refreshed.identity_profiles.find(
        (profile) => profile.id === activeProfile.id,
      );
      if (updatedProfile) {
        setProfiles((items) =>
          items.map((profile) =>
            profile.id === activeProfile.id
              ? {
                  ...profile,
                  logo_url: updatedProfile.logo_url,
                  hero_image_url: updatedProfile.hero_image_url,
                  has_custom_logo: updatedProfile.has_custom_logo,
                  has_custom_hero_image: updatedProfile.has_custom_hero_image,
                }
              : profile,
          ),
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText("تعذر إعادة الهوية الافتراضية."));
    } finally {
      setAssetBusy(false);
    }
  }

  async function simulate(path: string) {
    if (!current) return;
    setError("");
    try {
      const result = await api<Record<string, unknown>>(
        `/admin/authority-settings/${current.directorate_id}${path}`,
        { method: "POST" },
      );
      setError(JSON.stringify(result, null, 1));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tText("تعذر إكمال المحاكاة."));
    }
  }

  return (
    <AdminPage
      title={tText("إعدادات الهيئة الرئيسية")}
      subtitle={tText(
        "حدود الملفات والأرشفة والتقارير وهوية الموقع والتحقق من الهوية؛ الإعدادات ترثها الجهات التابعة.",
      )}
      required="authority.settings.manage"
      globalOnly={false}
    >
      {isSystem && roots.length > 1 && (
        <label className="field-label" style={{ maxWidth: 480, marginTop: 12 }}>
          {tText("اختر الهيئة الرئيسية لإدارة إعداداتها")}
          <select
            className="field"
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
          >
            <option value="">{tText("اختر هيئة")}</option>
            {roots.map((item) => (
              <option key={item.id} value={item.id}>
                {item.hierarchy_path ?? item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {canBackup && (
        <div className="row" style={{ justifyContent: "flex-end", margin: "12px 0" }}>
          <button
            className="btn secondary"
            type="button"
            onClick={() =>
              downloadFile("/admin/backup.zip", "backup.zip").catch((cause) =>
                setError(String(cause.message)),
              )
            }
          >
            {tText("تنزيل نسخة احتياطية محمية")}
          </button>
        </div>
      )}
      {list.isLoading || dirs.isLoading ? (
        <div className="skeleton" />
      ) : list.error || dirs.error ? (
        <div className="status error" role="alert">
          {tText("تعذر تحميل إعدادات الهيئة.")}{" "}
          <button className="btn secondary" type="button" onClick={() => void list.refetch()}>
            {tText("إعادة المحاولة")}
          </button>
        </div>
      ) : !current ? (
        <div className="status info">{tText("لا توجد هيئة رئيسية ضمن صلاحيات هذا الحساب.")}</div>
      ) : (
        <>
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <h2 style={{ margin: 0 }}>{authorityName}</h2>
            <button
              type="button"
              className="btn"
              disabled={save.busy || assetBusy || dirtyTabs.length === 0}
              onClick={() => void saveSection("all")}
            >
              {save.busy
                ? tText("جارٍ الحفظ…")
                : lang === "en"
                  ? `Save all changes${dirtyTabs.length ? ` (${dirtyTabs.length})` : ""}`
                  : `حفظ جميع التغييرات${dirtyTabs.length ? ` (${dirtyTabs.length})` : ""}`}
            </button>
          </div>
          <div
            role="tablist"
            aria-label={tText("تبويبات إعدادات الهيئة")}
            className="row"
            style={{ gap: 8, flexWrap: "wrap", margin: "12px 0" }}
          >
            {TAB_LABELS.map((item) => {
              const isDirty = dirtyTabs.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  className={tab === item.id ? "btn" : "btn secondary"}
                  onClick={() => setTab(item.id)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  {tText(item.label)}
                  {isDirty && (
                    <span
                      aria-label={lang === "en" ? "Unsaved changes" : "تغييرات غير محفوظة"}
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: "#f59e0b",
                        display: "inline-block",
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <section className="panel" role="tabpanel">
            {tab === "files" && (
              <FilesTab
                limits={limits}
                onChange={setLimits}
                busy={save.busy}
                onSave={() => void saveSection("files")}
              />
            )}
            {tab === "archive" && (
              <ArchiveTab
                archiveDays={archiveDays}
                onChange={setArchiveDays}
                busy={save.busy}
                onSave={() => void saveSection("archive")}
              />
            )}
            {tab === "reports" && (
              <ReportsTab
                report={report}
                onChange={setReport}
                busy={save.busy}
                onSave={() => void saveSection("reports")}
                onSimulate={() => void simulate("/report/send")}
              />
            )}
            {tab === "identity" && (
              <IdentityTab
                profiles={profiles}
                activeProfileId={activeProfileId}
                activeProfile={activeProfile}
                activeProfilePersisted={activeProfilePersisted}
                busy={save.busy}
                assetBusy={assetBusy}
                onSelectProfile={setActiveProfileId}
                onUpdateProfiles={setProfiles}
                onChangeColor={changeColor}
                onAddIdentity={addIdentity}
                onUploadAsset={(asset, file) => void uploadIdentityAsset(asset, file)}
                onResetAsset={(asset) => void resetIdentityAsset(asset)}
                onSave={() => void saveSection("identity")}
              />
            )}
            {tab === "identity-check" && (
              <IdentityCheckTab
                enabled={identityCheck}
                onChange={setIdentityCheck}
                busy={save.busy}
                onSave={() => void saveSection("identity-check")}
              />
            )}
          </section>
          <AdminAlert text={save.message || error} isError={save.isError || !!error} />
        </>
      )}
    </AdminPage>
  );
}
