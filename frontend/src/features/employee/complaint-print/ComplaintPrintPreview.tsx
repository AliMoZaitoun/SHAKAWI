import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Check, FileText, Printer, Save, X, Download } from "lucide-react";
import { api } from "../../../shared/api/client";
import { useResource } from "../../../shared/api/hooks";
import type { Complaint, Directorate } from "../../../shared/api/types";
import { BrandMark, useBranding } from "../../../shared/branding/Branding";
import { useI18n } from "../../../shared/i18n/I18n";
import { downloadFile } from "../../../shared/api/download";
import "./ComplaintPrintPreview.css";

export type ComplaintPrintSection =
  | "tracking_code"
  | "title"
  | "details"
  | "directorate"
  | "category"
  | "created_at"
  | "status"
  | "progress"
  | "resolution_report"
  | "public_updates"
  | "citizen_contact";

export type ComplaintPrintIdentity = {
  countryName?: string;
  entityName?: string;
  directorateName?: string;
  systemName?: string;
  logoUrl?: string;
};

export type ComplaintPrintPermissions = {
  /** طباعة اسم المواطن وهاتفه. بدونها يُخفى القسم حتى عن الموظف. */
  canViewCitizenContact?: boolean;
  /** القيمة false تخفي تقرير المعالجة. المواطن لا يراه إذا resolution_report_public === false. */
  canViewResolutionReport?: boolean;
  /** تشغيل الأقسام وإيقافها. المواطن يبقى على القالب إذا تُركت فارغة. */
  canToggleSections?: boolean;
  canSaveDefaults?: boolean;
  /** اسم المستخدم من الجلسة. لا يُكتَب يدوياً داخل الحوار. */
  exporterName?: string;
  /** قائمة سماح من الخادم. ما خارجها لا يُعرض ولا يُطبع. */
  allowedSections?: ComplaintPrintSection[];
};

export type ComplaintPrintAttachment = {
  name?: string | null;
  file_name?: string | null;
  filename?: string | null;
};

type PrintTemplate = {
  titles: Record<string, string>;
  default_sections: string[];
  identity?: {
    country_name?: string;
    entity_name?: string;
    directorate_name?: string;
    system_name?: string;
    logo_url?: string;
  };
};

type PrintNote = {
  id?: string | number;
  note?: string;
  created_at?: string;
  is_internal?: boolean;
  audience?: string;
  is_public?: boolean;
};

type Props = {
  complaint: Complaint;
  audience: "staff" | "citizen";
  canSaveDefaults?: boolean;
  /** الجلسة الحالية، نفس كائن session الموجود في صفحة الموظف. */
  session?: unknown;
  permissions?: ComplaintPrintPermissions;
  identity?: ComplaintPrintIdentity;
  attachments?: readonly ComplaintPrintAttachment[];
};

const SECTION_IDS: ComplaintPrintSection[] = [
  "tracking_code",
  "title",
  "details",
  "directorate",
  "category",
  "created_at",
  "status",
  "progress",
  "resolution_report",
  "public_updates",
  "citizen_contact",
];

const FIELD_SECTIONS: ComplaintPrintSection[] = [
  "tracking_code",
  "title",
  "directorate",
  "category",
  "created_at",
  "status",
  "progress",
];

const PROSE_SECTIONS: ComplaintPrintSection[] = [
  "details",
  "resolution_report",
  "public_updates",
  "citizen_contact",
];

const FALLBACK_SECTIONS: ComplaintPrintSection[] = [
  "tracking_code",
  "title",
  "details",
  "directorate",
  "category",
  "created_at",
  "status",
  "progress",
  "resolution_report",
  "public_updates",
];

const SECTION_LABELS: Record<ComplaintPrintSection, string> = {
  tracking_code: "رمز المتابعة",
  title: "عنوان الشكوى",
  details: "تفاصيل الشكوى",
  directorate: "الجهة المختصة",
  category: "التصنيف",
  created_at: "تاريخ التقديم",
  status: "الحالة",
  progress: "تقدم المعالجة",
  resolution_report: "تقرير المعالجة",
  public_updates: "التحديثات العامة",
  citizen_contact: "بيانات التواصل",
};

const DOCUMENT_TITLE = "إفادة متابعة شكوى";

function isSection(value: string): value is ComplaintPrintSection {
  return SECTION_IDS.includes(value as ComplaintPrintSection);
}

function clean(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function firstText(...values: unknown[]) {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return "";
}

function textField(source: unknown, keys: string[]) {
  if (!source || typeof source !== "object") return "";
  const record = source as Record<string, unknown>;
  for (const key of keys) {
    const text = clean(record[key]);
    if (text) return text;
  }
  return "";
}

function safeImageUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("blob:") || trimmed.startsWith("data:")) return "";
  if (trimmed.startsWith("/")) return trimmed;
  try {
    const url = new URL(trimmed, "https://placeholder.local");
    if (url.protocol === "https:" || url.protocol === "http:") return trimmed;
  } catch {
    return "";
  }
  return "";
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function makeExportNumber(trackingCode: string, now: Date) {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const tail =
    trackingCode
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(-6)
      .toUpperCase() || "000000";
  return `ص-${stamp}-${tail}`;
}

function formatOfficialDate(value: string, lang: string, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const locale = lang === "ar" ? "ar" : "en";
  try {
    const gregorian = new Intl.DateTimeFormat(locale, {
      calendar: "gregory",
      day: "numeric",
      month: "long",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
    }).format(date);
    let hijri = "";
    try {
      hijri = new Intl.DateTimeFormat(locale, {
        calendar: "islamic",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date);
    } catch {
      hijri = "";
    }
    if (!hijri) return gregorian;
    return lang === "ar" ? `${gregorian} م، الموافق ${hijri}` : `${gregorian} (${hijri} AH)`;
  } catch {
    return date.toLocaleString();
  }
}

function statusLabel(status: Complaint["status"], tText: (source: string) => string) {
  const labels: Record<Complaint["status"], string> = {
    PENDING: "جديدة",
    IN_PROGRESS: "قيد المعالجة",
    RESOLVED: "تمت المعالجة",
    REJECTED: "مرفوضة",
  };
  return tText(labels[status] ?? status);
}

function isPublicNote(note: PrintNote) {
  if (note.is_internal === true) return false;
  const audience = clean(note.audience).toLowerCase();
  if (audience === "internal" || audience === "staff" || audience === "private") return false;
  return (
    note.is_public === true ||
    audience === "public" ||
    audience === "citizen" ||
    audience === "external"
  );
}

function attachmentLabel(item: ComplaintPrintAttachment) {
  return firstText(item.name, item.file_name, item.filename);
}

function allowKey(sections: ComplaintPrintSection[] | undefined) {
  return sections?.join("|") ?? "";
}

type SessionProfile = {
  name: string;
  roleLabel: string;
  isSystemAdmin: boolean;
};

function asRecord(value: unknown) {
  if (!value || typeof value !== "object") return null;
  return value as Record<string, unknown>;
}

function personName(record: Record<string, unknown> | null) {
  if (!record) return "";
  const direct = firstText(
    record.full_name,
    record.fullName,
    record.display_name,
    record.displayName,
    record.name,
  );
  if (direct) return direct;
  const first = firstText(record.first_name, record.firstName, record.given_name);
  const last = firstText(record.last_name, record.lastName, record.family_name);
  return [first, last].filter(Boolean).join(" ");
}

function roleText(record: Record<string, unknown> | null) {
  if (!record) return "";
  const role = record.role ?? record.user_role ?? record.role_name ?? record.roleName;
  if (typeof role === "string") return role.trim();
  const nested = asRecord(role);
  return firstText(nested?.name, nested?.label, nested?.code, nested?.slug);
}

function readSessionProfile(session: unknown): SessionProfile {
  const root = asRecord(session);
  const candidates = [
    root?.user,
    root?.account,
    root?.employee,
    root?.staff,
    root?.profile,
    root?.actor,
    root,
  ]
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => Boolean(item));

  let name = "";
  let role = "";
  for (const candidate of candidates) {
    if (!name) name = personName(candidate);
    if (!role) role = roleText(candidate);
  }

  const compact = role.toLowerCase().replace(/[\s-]+/g, "_");
  const isSystemAdmin =
    compact === "system_admin" ||
    compact === "super_admin" ||
    compact === "superadmin" ||
    compact.includes("system_admin") ||
    root?.is_system_admin === true ||
    root?.isSystemAdmin === true;

  let roleLabel = "";
  if (isSystemAdmin) roleLabel = "مدير النظام";
  else if (/[\u0600-\u06FF]/.test(role)) roleLabel = role;

  return { name, roleLabel, isSystemAdmin };
}

function FieldValue({
  text,
  emptyLabel,
  latin = false,
  preserve = false,
}: {
  text: string;
  emptyLabel: string;
  latin?: boolean;
  preserve?: boolean;
}) {
  if (!text.trim()) return <span className="cpp-empty">{emptyLabel}</span>;
  if (latin) {
    return (
      <span className="cpp-latin" dir="ltr" translate="no">
        {text}
      </span>
    );
  }
  return <span className={preserve ? "cpp-preserve" : undefined}>{text}</span>;
}

export function ComplaintPrintPreview({
  complaint,
  audience,
  canSaveDefaults = false,
  session,
  permissions,
  identity,
  attachments,
}: Props) {
  const { lang, tText } = useI18n();
  const branding = useBranding();
  const directorates = useResource<Directorate[]>("/directorates", lang);
  const dialogId = useId();
  const titleInputId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const initializedTemplate = useRef(false);
  const titleDirty = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const [template, setTemplate] = useState<PrintTemplate>({
    titles: {},
    default_sections: FALLBACK_SECTIONS,
  });
  const [templateIdentity, setTemplateIdentity] = useState<ComplaintPrintIdentity>({});
  const [selectedSections, setSelectedSections] =
    useState<ComplaintPrintSection[]>(FALLBACK_SECTIONS);
  const [templateTitleDraft, setTemplateTitleDraft] = useState("");
  const [saveNotice, setSaveNotice] = useState("");
  const [saveTone, setSaveTone] = useState<"success" | "error" | "">("");
  const [savingDefaults, setSavingDefaults] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [exportNumber, setExportNumber] = useState("");
  const [exportedAt, setExportedAt] = useState("");

  const direction = lang === "ar" ? "rtl" : "ltr";
  const emptyLabel = tText("لا يوجد");
  const profile = useMemo(() => readSessionProfile(session), [session]);
  const isAdmin = Boolean(canSaveDefaults || permissions?.canSaveDefaults || profile.isSystemAdmin);
  const canToggle = permissions?.canToggleSections ?? audience === "staff";
  const exporterName = firstText(permissions?.exporterName, profile.name);
  const exporterRole = profile.roleLabel;
  const resolutionIsPublic = (complaint as { resolution_report_public?: boolean })
    .resolution_report_public;

  const permittedSections = useMemo(() => {
    const allow = permissions?.allowedSections;
    return SECTION_IDS.filter((section) => {
      if (allow && !allow.includes(section)) return false;
      if (section === "citizen_contact") {
        if (audience !== "staff") return false;
        if (permissions?.canViewCitizenContact === false) return false;
        if (permissions?.canViewCitizenContact === true) return true;
        if (allow?.includes("citizen_contact")) return true;
        return isAdmin;
      }
      if (section === "resolution_report") {
        if (permissions?.canViewResolutionReport === false) return false;
        if (audience === "citizen" && resolutionIsPublic === false) return false;
      }
      return true;
    });
  }, [
    allowKey(permissions?.allowedSections),
    audience,
    isAdmin,
    permissions?.canViewCitizenContact,
    permissions?.canViewResolutionReport,
    resolutionIsPublic,
  ]);

  const permittedRef = useRef(permittedSections);
  permittedRef.current = permittedSections;

  const activeSections = useMemo(
    () =>
      SECTION_IDS.filter(
        (section) => selectedSections.includes(section) && permittedSections.includes(section),
      ),
    [permittedSections, selectedSections],
  );

  const publicNotes = useMemo(
    () => ((complaint.notes ?? []) as PrintNote[]).filter(isPublicNote),
    [complaint.notes],
  );

  const directorateList = Array.isArray(directorates.data) ? directorates.data : [];
  const directorateName =
    directorateList.find((item) => item.id === complaint.directorate_id)?.hierarchy_path ??
    directorateList.find((item) => item.id === complaint.directorate_id)?.name ??
    "";

  const brandingIdentity = useMemo<ComplaintPrintIdentity>(
    () => ({
      countryName: textField(branding, ["country_name", "countryName"]),
      entityName: textField(branding, [
        "entity_name",
        "entityName",
        "organization_name",
        "organizationName",
        "name",
      ]),
      directorateName: textField(branding, ["directorate_name", "directorateName"]),
      systemName: textField(branding, ["system_name", "systemName"]),
      logoUrl: textField(branding, ["logo_url", "logoUrl"]),
    }),
    [branding],
  );

  const countryName = firstText(
    identity?.countryName,
    templateIdentity.countryName,
    brandingIdentity.countryName,
  );
  const entityName = firstText(
    identity?.entityName,
    templateIdentity.entityName,
    brandingIdentity.entityName,
  );
  const orgUnitName = firstText(
    identity?.directorateName,
    templateIdentity.directorateName,
    brandingIdentity.directorateName,
  );
  const systemName =
    firstText(identity?.systemName, templateIdentity.systemName, brandingIdentity.systemName) ||
    tText("نظام الشكاوى الإلكتروني");
  const logoSource = safeImageUrl(
    firstText(identity?.logoUrl, templateIdentity.logoUrl, brandingIdentity.logoUrl),
  );
  const documentTitle = isAdmin
    ? firstText(templateTitleDraft, template.titles[lang], template.titles.en) ||
      tText(DOCUMENT_TITLE)
    : firstText(template.titles[lang], template.titles.en) || tText(DOCUMENT_TITLE);

  const attachmentNames = (
    attachments ??
    (complaint as { attachments?: ComplaintPrintAttachment[] }).attachments ??
    []
  )
    .map(attachmentLabel)
    .filter(Boolean);

  useEffect(() => {
    titleDirty.current = false;
  }, [lang]);

  useEffect(() => {
    let mounted = true;
    api<PrintTemplate>("/print-template", { language: lang })
      .then((result) => {
        if (!mounted) return;
        const safeSections = Array.isArray(result.default_sections)
          ? result.default_sections.filter(isSection)
          : FALLBACK_SECTIONS;
        const safeTitles = result.titles && typeof result.titles === "object" ? result.titles : {};
        const remoteIdentity = result.identity;
        setTemplate({ titles: safeTitles, default_sections: safeSections });
        setTemplateIdentity({
          countryName: clean(remoteIdentity?.country_name),
          entityName: clean(remoteIdentity?.entity_name),
          directorateName: clean(remoteIdentity?.directorate_name),
          systemName: clean(remoteIdentity?.system_name),
          logoUrl: clean(remoteIdentity?.logo_url),
        });
        if (!titleDirty.current) setTemplateTitleDraft(clean(safeTitles[lang]));
        if (!initializedTemplate.current) {
          const source = safeSections.length ? safeSections : FALLBACK_SECTIONS;
          const allowed = permittedRef.current;
          setSelectedSections(source.filter((section) => allowed.includes(section)));
          initializedTemplate.current = true;
        }
      })
      .catch(() => {
        if (!initializedTemplate.current) {
          const allowed = permittedRef.current;
          setSelectedSections(FALLBACK_SECTIONS.filter((section) => allowed.includes(section)));
          initializedTemplate.current = true;
        }
      });
    return () => {
      mounted = false;
    };
  }, [audience, lang]);

  useEffect(() => {
    setSelectedSections((current) =>
      current.filter((section) => permittedSections.includes(section)),
    );
  }, [permittedSections]);

  useEffect(() => {
    if (!isOpen) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsOpen(false);
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previousFocus.current?.focus();
    };
  }, [isOpen]);

  function openDialog() {
    const now = new Date();
    setExportedAt(now.toISOString());
    setExportNumber(makeExportNumber(complaint.tracking_code || "", now));
    setSaveNotice("");
    setSaveTone("");
    setIsOpen(true);
  }

  function toggleSection(section: ComplaintPrintSection) {
    if (!canToggle || !permittedSections.includes(section)) return;
    setSelectedSections((current) =>
      current.includes(section)
        ? current.filter((item) => item !== section)
        : [...current, section],
    );
  }

  function handleTemplateTitle(event: ChangeEvent<HTMLInputElement>) {
    titleDirty.current = true;
    setTemplateTitleDraft(event.target.value);
  }

  async function saveDefaults() {
    setSavingDefaults(true);
    setSaveNotice("");
    setSaveTone("");
    try {
      const titles = {
        ...template.titles,
        [lang]: firstText(templateTitleDraft) || tText(DOCUMENT_TITLE),
      };
      const default_sections = SECTION_IDS.filter(
        (section) => selectedSections.includes(section) && permittedSections.includes(section),
      );
      await api("/admin/settings/print-template", {
        method: "PUT",
        language: lang,
        body: { titles, default_sections },
      });
      setTemplate((current) => ({ ...current, titles, default_sections }));
      setTemplateTitleDraft(titles[lang] === tText(DOCUMENT_TITLE) ? "" : titles[lang]);
      titleDirty.current = false;
      setSaveTone("success");
      setSaveNotice(tText("تم حفظ عنوان القالب والأقسام الافتراضية."));
    } catch (error) {
      setSaveTone("error");
      setSaveNotice(error instanceof Error ? error.message : tText("تعذر حفظ القالب الافتراضي."));
    } finally {
      setSavingDefaults(false);
    }
  }

  async function handleDownloadPdf() {
    setDownloadingPdf(true);
    setSaveNotice("");
    setSaveTone("");
    try {
      await downloadFile(
        `/complaints/${complaint.id}/statement.pdf?lang=${lang}&sections=${encodeURIComponent(activeSections.join(","))}`,
        `statement-${complaint.tracking_code || complaint.id}.pdf`,
      );
    } catch (error) {
      setSaveTone("error");
      setSaveNotice(error instanceof Error ? error.message : tText("تعذر تحميل ملف PDF."));
    } finally {
      setDownloadingPdf(false);
    }
  }

  function sectionLabel(section: ComplaintPrintSection) {
    return tText(SECTION_LABELS[section]);
  }

  function fieldText(section: ComplaintPrintSection) {
    switch (section) {
      case "tracking_code":
        return complaint.tracking_code || "";
      case "title":
        return complaint.title || "";
      case "directorate":
        return directorateName;
      case "category":
        return complaint.category ? tText(complaint.category) : "";
      case "created_at":
        return complaint.created_at ? formatOfficialDate(complaint.created_at, lang, true) : "";
      case "status":
        return statusLabel(complaint.status, tText);
      case "progress":
        return `${Math.max(0, Math.min(100, Number(complaint.progress) || 0))}%`;
      default:
        return "";
    }
  }

  function renderProse(section: ComplaintPrintSection) {
    const heading = sectionLabel(section);
    if (section === "details") {
      return (
        <section className="cpp-prose" key={section}>
          <h2>{heading}</h2>
          <p className="cpp-preserve">
            <FieldValue text={complaint.details || ""} emptyLabel={emptyLabel} preserve />
          </p>
        </section>
      );
    }
    if (section === "resolution_report") {
      return (
        <section className="cpp-prose" key={section}>
          <h2>{heading}</h2>
          <p className="cpp-preserve">
            <FieldValue text={complaint.resolution_report || ""} emptyLabel={emptyLabel} preserve />
          </p>
        </section>
      );
    }
    if (section === "public_updates") {
      return (
        <section className="cpp-prose" key={section}>
          <h2>{heading}</h2>
          {publicNotes.length === 0 ? (
            <p className="cpp-empty">{emptyLabel}</p>
          ) : (
            <div className="cpp-updates">
              {publicNotes.map((note, index) => (
                <article className="cpp-update" key={note.id ?? index}>
                  <p className="cpp-preserve">
                    <FieldValue text={note.note || ""} emptyLabel={emptyLabel} preserve />
                  </p>
                  <time>
                    {note.created_at ? formatOfficialDate(note.created_at, lang, true) : emptyLabel}
                  </time>
                </article>
              ))}
            </div>
          )}
        </section>
      );
    }
    const citizenName = [complaint.citizen?.first_name, complaint.citizen?.last_name]
      .filter(Boolean)
      .join(" ");
    const phone = clean(complaint.citizen?.phone);
    return (
      <section className="cpp-prose" key={section}>
        <h2>{heading}</h2>
        <dl className="cpp-contact-list">
          <div>
            <dt>{tText("الاسم")}</dt>
            <dd>
              <FieldValue text={citizenName} emptyLabel={emptyLabel} />
            </dd>
          </div>
          <div>
            <dt>{tText("الهاتف")}</dt>
            <dd>
              <FieldValue text={phone} emptyLabel={emptyLabel} latin />
            </dd>
          </div>
        </dl>
      </section>
    );
  }

  const fieldSections = FIELD_SECTIONS.filter((section) => activeSections.includes(section));
  const proseSections = PROSE_SECTIONS.filter((section) => activeSections.includes(section));
  const lockedSections = activeSections;

  return (
    <div className="cpp-root" data-open={isOpen ? "true" : "false"} dir={direction}>
      <button className="cpp-open-button" type="button" onClick={openDialog}>
        <Printer size={17} aria-hidden="true" />
        <span>{tText("طباعة الإفادة")}</span>
      </button>

      {isOpen && (
        <div
          className="cpp-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <div
            aria-describedby={`${dialogId}-description`}
            aria-labelledby={`${dialogId}-heading`}
            aria-modal="true"
            className="cpp-dialog"
            id={dialogId}
            ref={dialogRef}
            role="dialog"
          >
            <header className="cpp-dialog-header">
              <div className="cpp-dialog-title">
                <span className="cpp-dialog-icon">
                  <FileText size={19} aria-hidden="true" />
                </span>
                <div>
                  <h2 id={`${dialogId}-heading`}>{tText("إخراج إفادة رسمية")}</h2>
                  <p id={`${dialogId}-description`}>
                    {tText(
                      "تُطبع وفق القالب المعتمد وصلاحية المُخرج، من غير شعار أو عنوان يُغيَّران لهذه الشكوى.",
                    )}
                  </p>
                </div>
              </div>
              <button
                aria-label={tText("إغلاق")}
                className="cpp-icon-button"
                onClick={() => setIsOpen(false)}
                ref={closeRef}
                type="button"
              >
                <X size={19} aria-hidden="true" />
              </button>
            </header>

            <div className="cpp-dialog-body">
              <aside className="cpp-controls" aria-label={tText("إعدادات الإفادة")}>
                <div className="cpp-identity-note">
                  <strong>{tText("ترويسة الجهة")}</strong>
                  <span>{entityName || systemName}</span>
                  <span>
                    {tText("الشعار يُؤخذ من إعدادات الجهة فقط، ولا يُرفع من هذه الشاشة.")}
                  </span>
                </div>

                {isAdmin && (
                  <div className="cpp-title-field">
                    <label className="cpp-field-label" htmlFor={titleInputId}>
                      {tText("عنوان القالب")}
                    </label>
                    <input
                      autoComplete="off"
                      className="cpp-text-input"
                      id={titleInputId}
                      maxLength={120}
                      onChange={handleTemplateTitle}
                      placeholder={tText(DOCUMENT_TITLE)}
                      value={templateTitleDraft}
                    />
                    <p className="cpp-help">{tText("عنوان نوع الوثيقة، وليس عنوان هذه الشكوى.")}</p>
                  </div>
                )}

                {canToggle ? (
                  <fieldset className="cpp-section-fieldset">
                    <legend>{tText("الأقسام")}</legend>
                    <div className="cpp-section-list">
                      {permittedSections.map((section) => (
                        <label className="cpp-check-row" key={section}>
                          <input
                            checked={activeSections.includes(section)}
                            onChange={() => toggleSection(section)}
                            type="checkbox"
                          />
                          <span className="cpp-checkmark" aria-hidden="true">
                            <Check size={13} />
                          </span>
                          <span>{sectionLabel(section)}</span>
                        </label>
                      ))}
                    </div>
                    <p className="cpp-help">
                      {tText(
                        "الأقسام الحساسة لا تظهر إلا إذا كانت داخل صلاحيتك. رمز المتابعة يبقى في قيد الموضوع.",
                      )}
                    </p>
                  </fieldset>
                ) : (
                  <div className="cpp-locked-block">
                    <h3>{tText("محتوى النسخة المعتمدة")}</h3>
                    <ul className="cpp-locked-list">
                      {lockedSections.map((section) => (
                        <li key={section}>{sectionLabel(section)}</li>
                      ))}
                    </ul>
                    <p className="cpp-help">
                      {tText("الأقسام مثبتة في القالب، ولا يمكن تغييرها من هذه الشاشة.")}
                    </p>
                  </div>
                )}

                {isAdmin && (
                  <div className="cpp-default-save">
                    <button
                      className="cpp-save-button"
                      disabled={savingDefaults || activeSections.length === 0}
                      onClick={() => void saveDefaults()}
                      type="button"
                    >
                      <Save size={16} aria-hidden="true" />
                      {savingDefaults ? tText("جارٍ الحفظ…") : tText("حفظ القالب الافتراضي")}
                    </button>
                    <p className="cpp-help">
                      {tText(
                        "يُحفظ عنوان الإفادة والأقسام فقط. لا يُحفظ محتوى الشكوى ولا أي شعار.",
                      )}
                    </p>
                    {saveNotice && (
                      <p
                        className={`cpp-inline-notice ${saveTone === "success" ? "is-success" : "is-error"}`}
                        role="status"
                      >
                        {saveNotice}
                      </p>
                    )}
                  </div>
                )}
              </aside>

              <main className="cpp-preview-area">
                <div className="cpp-preview-caption">
                  <span>{tText("معاينة الإفادة")}</span>
                  <span>{tText("نسخة غير مختومة")}</span>
                </div>
                <article className="cpp-print-sheet" dir={direction} lang={lang}>
                  <p className="cpp-watermark" aria-hidden="true">
                    {tText("نسخة غير مختومة")}
                  </p>
                  <header className="cpp-letterhead">
                    <div className="cpp-letterhead-brand">
                      {logoSource ? (
                        <img className="cpp-document-logo" src={logoSource} alt="" />
                      ) : (
                        <span className="cpp-document-mark">
                          <BrandMark size={22} />
                        </span>
                      )}
                      <div>
                        {countryName && <span className="cpp-country">{countryName}</span>}
                        {entityName && <strong>{entityName}</strong>}
                        {orgUnitName && <span>{orgUnitName}</span>}
                        <span>{systemName}</span>
                      </div>
                    </div>
                    <div className="cpp-letterhead-meta">
                      <span>{tText("للاستخدام الرسمي")}</span>
                      <span className="cpp-latin" dir="ltr" translate="no">
                        {exportNumber}
                      </span>
                    </div>
                  </header>
                  <div className="cpp-letterhead-rule" />

                  <h1>{documentTitle}</h1>
                  <p className="cpp-subject">
                    <span className="cpp-subject-label">{tText("الموضوع")}</span>
                    <span>{tText("متابعة الشكوى رقم")}</span>
                    <FieldValue
                      text={complaint.tracking_code || ""}
                      emptyLabel={emptyLabel}
                      latin
                    />
                  </p>

                  <dl className="cpp-identity-grid">
                    <div>
                      <dt>{tText("رقم الإخراج")}</dt>
                      <dd>
                        <FieldValue text={exportNumber} emptyLabel={emptyLabel} latin />
                      </dd>
                    </div>
                    <div>
                      <dt>{tText("تاريخ الإخراج")}</dt>
                      <dd>
                        {exportedAt ? formatOfficialDate(exportedAt, lang, true) : emptyLabel}
                      </dd>
                    </div>
                  </dl>

                  {fieldSections.length > 0 && (
                    <>
                      <h2 className="cpp-block-title">{tText("بيانات الشكوى")}</h2>
                      <table className="cpp-data-table">
                        <tbody>
                          {fieldSections.map((section) => (
                            <tr key={section}>
                              <th scope="row">{sectionLabel(section)}</th>
                              <td>
                                <FieldValue
                                  text={fieldText(section)}
                                  emptyLabel={emptyLabel}
                                  latin={section === "tracking_code" || section === "progress"}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}

                  {proseSections.map(renderProse)}

                  {activeSections.length === 0 && (
                    <p className="cpp-no-sections">
                      {tText("لا توجد بيانات مشمولة في هذه الإفادة.")}
                    </p>
                  )}

                  <section className="cpp-prose cpp-attachments">
                    <h2>{tText("المرفقات")}</h2>
                    {attachmentNames.length === 0 ? (
                      <p className="cpp-empty">{tText("لا يوجد مرفقات")}</p>
                    ) : (
                      <ol>
                        {attachmentNames.map((name, index) => (
                          <li key={`${name}-${index}`}>{name}</li>
                        ))}
                      </ol>
                    )}
                    <p className="cpp-attachment-note">
                      {tText("أسماء المرفقات للعلم فقط، والملفات نفسها غير مضمّنة في هذه النسخة.")}
                    </p>
                  </section>

                  <section className="cpp-signoff" aria-label={tText("التوقيع والختم")}>
                    <div>
                      <h2>{tText("المُعد")}</h2>
                      <p>{exporterName || tText("غير معرّف في الجلسة")}</p>
                      {exporterRole ? <span>{tText(exporterRole)}</span> : null}
                      <span>
                        {exporterName
                          ? tText("من حساب الجلسة الحالية")
                          : tText("لم تُمرَّر الجلسة إلى الطباعة")}
                      </span>
                    </div>
                    <div>
                      <h2>{tText("التوقيع")}</h2>
                      <br />
                      <span className="cpp-sign-line" />
                    </div>
                    {/* <div>
                      <h2>{tText("الختم")}</h2>
                      <span className="cpp-stamp-box">{tText("مكان الختم")}</span>
                    </div> */}
                  </section>

                  <footer className="cpp-legal">
                    <p>
                      {tText(
                        "أُخرجت هذه الإفادة آلياً من النظام للعلم بمتابعة الشكوى، ولا تُعد صورة طبق الأصل ولا منتجة لآثارها الرسمية إلا بعد توقيعها وختمها من الجهة المختصة.",
                      )}
                    </p>
                    <p>
                      <span>{tText("المُخرج")}: </span>
                      <span>{exporterName || tText("غير معرّف في الجلسة")}</span>
                    </p>
                    <p>{tText("لم تُدرج الملاحظات الداخلية ولا ملفات الشكوى.")}</p>
                    <p>
                      {tText(
                        "ما لم يظهر من الأقسام فهو خارج القالب المعتمد أو خارج صلاحية المُخرج.",
                      )}
                    </p>
                  </footer>
                </article>
              </main>
            </div>

            <footer className="cpp-dialog-footer">
              <p>{tText("النسخة غير مختومة. التحديثات الداخلية والملفات لا تُطبع.")}</p>
              <div className="cpp-actions">
                <button
                  className="cpp-cancel-button"
                  onClick={() => setIsOpen(false)}
                  type="button"
                >
                  {tText("إغلاق")}
                </button>
                <button
                  className={`btn btn-progress${downloadingPdf ? " is-busy" : ""}`}
                  disabled={downloadingPdf || activeSections.length === 0}
                  onClick={() => void handleDownloadPdf()}
                  type="button"
                >
                  <Download size={16} aria-hidden="true" />
                  {downloadingPdf ? tText("جارٍ التجهيز…") : tText("تحميل PDF")}
                </button>
              </div>
            </footer>
            <p className="cpp-page-number" aria-hidden="true" />
          </div>
        </div>
      )}
    </div>
  );
}

export default ComplaintPrintPreview;
