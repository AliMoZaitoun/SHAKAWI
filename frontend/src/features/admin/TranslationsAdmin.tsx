import { LanguagesPanel } from "./LanguagesAdmin";
import { AdminPage } from "./AdminPage";
import { useI18n } from "../../shared/i18n/I18n";

export function TranslationsAdmin() {
  const { tText } = useI18n();
  return (
    <AdminPage title={tText("اللغات والترجمات")} subtitle={tText("إدارة اللغات واستيراد ملف Excel واحد لترجمات النظام.")}>
      <LanguagesPanel />
    </AdminPage>
  );
}
