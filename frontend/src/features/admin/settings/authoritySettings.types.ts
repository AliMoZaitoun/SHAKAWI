import { DEFAULT_BRAND_COLORS } from "../../../shared/branding/Branding";

export type Report = {
  schedule: "disabled" | "daily" | "every_3_days" | "weekly" | "monthly" | "quarterly";
  channel: "email" | "telegram";
  recipient: string;
  scope: "authority" | "authority_and_children";
  last_sent_at?: string | null;
};

export type ReportSettings = Report & {
  enabled: boolean;
  last_sent_at?: string | null;
  last_status?: string;
};

export type IdentityProfile = {
  id: string;
  name: string;
  colors: Record<keyof typeof DEFAULT_BRAND_COLORS, string>;
  logo_url: string | null;
  hero_image_url: string | null;
  has_custom_logo: boolean;
  has_custom_hero_image: boolean;
  hero_art_style: "flowing_lines" | "architectural" | "none";
  hero_image_opacity: number;
};

export type AuthoritySettings = {
  directorate_id: number;
  auto_archive_months: number | null;
  auto_archive_days: number | null;
  report: ReportSettings;
  identity: {
    inherited_from: number;
    is_inherited: boolean;
    brand_name: string;
    brand_primary_color: string;
  };
  upload_limits: { image: number; audio: number; video: number; document: number };
  identity_check_enabled: boolean;
  identity_profiles: IdentityProfile[];
  active_identity_profile_id: string;
};

export type Directorate = {
  id: number;
  name: string;
  parent_id: number | null;
  hierarchy_path?: string;
};

export type Tab = "files" | "archive" | "reports" | "identity" | "identity-check";

export const MIB = 1024 * 1024;
export const PROFILE_KEYS = Object.keys(
  DEFAULT_BRAND_COLORS,
) as (keyof typeof DEFAULT_BRAND_COLORS)[];

export const TAB_LABELS: { id: Tab; label: string }[] = [
  { id: "files", label: "حدود الملفات" },
  { id: "archive", label: "الأرشفة الدورية" },
  { id: "reports", label: "التقارير الدورية" },
  { id: "identity", label: "هوية الموقع" },
  { id: "identity-check", label: "التحقق من الهوية" },
];

export const COLOR_LABELS: Record<keyof typeof DEFAULT_BRAND_COLORS, string> = {
  brand_dark: "الداكن",
  brand_primary: "الرئيسي",
  brand_light: "الفاتح",
  brand_accent: "المميز",
  brand_gold: "الذهبي",
  brand_bg: "الخلفية",
  brand_card: "البطاقات",
  sidebar_item_bg: "خلفية القائمة",
};
