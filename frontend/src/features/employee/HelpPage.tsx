import type { ReactNode } from "react";
import { useSession } from "../../shared/api/hooks";
import { UiText } from "../../shared/i18n/UiText";
import { hasPermission } from "./permissions";

type HelpSection = {
  permission?: string;
  permissions?: string[];
  title: ReactNode;
  items: ReactNode[];
};
const sections: HelpSection[] = [
  {
    title: <UiText source="الحساب والتنقل" />,
    items: [
      <UiText source="استخدم القائمة الجانبية للانتقال إلى الأقسام المتاحة لحسابك؛ لا تظهر هنا الأقسام التي لا تملك صلاحية الوصول إليها." />,
      <UiText source="من صفحة الحساب راجع بياناتك الشخصية وحدّث كلمة المرور عند الحاجة، ثم سجّل الخروج من الجهاز المشترك." />,
    ],
  },
  {
    permission: "complaints.view",
    title: <UiText source="إدارة الشكاوى" />,
    items: [
      <UiText source="افتح قائمة الشكاوى لعرض الحالات ضمن نطاقك، ثم استخدم البحث والفلاتر لتحديد الحالة أو النوع أو الجهة." />,
      <UiText source="افتح تفاصيل الشكوى لقراءة بياناتها والمرفقات وسجل الإجراءات؛ عدّل الحالة والأولوية وأضف ملاحظة وفق صلاحيات دورك." />,
      <UiText source="عند إحالة الشكوى اختر الجهة المستقبلة، ثم اختر نوعاً تابعاً لتلك الجهة قبل تأكيد النقل." />,
      <UiText source="لا تُظهر صفحة الشفافية إلا الشكاوى المنشورة وحالاتها المسموح بعرضها؛ البيانات الشخصية تبقى خاصة." />,
    ],
  },
  {
    permission: "reports.view",
    title: <UiText source="الإحصاءات والتقارير" />,
    items: [
      <UiText source="حدد الفترة والجهة عند توفر الفلاتر؛ تعرض النتائج ما يقع ضمن نطاق صلاحياتك فقط." />,
      <UiText source="استخدم التصدير عند الحاجة إلى نسخة للمراجعة، وتعامل مع الملفات المصدّرة باعتبارها بيانات عمل داخلية." />,
    ],
  },
  {
    permission: "employees.manage",
    title: <UiText source="الموظفون" />,
    items: [
      <UiText source="ابحث بالاسم أو اسم المستخدم، ثم صفِّ القائمة بالحالة النشطة أو غير النشطة وبالمديرية." />,
      <UiText source="عند إضافة موظف أدخل بياناته واختر المديرية والدور المتاح ضمن نطاقك؛ المدير الفرعي يستطيع إسناد دور موظف الشكاوى فقط." />,
      <UiText source="عند تعديل موظف راجع حالة الحساب والمديرية والدور؛ تعطيل الحساب يمنع تسجيل الدخول ولا يحذف سجل العمل." />,
    ],
  },
  {
    permission: "directorates.manage",
    title: <UiText source="الهيئات والمديريات" />,
    items: [
      <UiText source="يعرض هذا القسم الهيئة التي تديرها وفروعها؛ أضف مديرية فرعية باختيار جهة أب ضمن نطاق الهيئة." />,
      <UiText source="حدّث الاسم والحالة والبيانات التنظيمية بعد مراجعتها؛ لا يمكن لمدير الهيئة نقل أو حذف الهيئة الرئيسية." />,
    ],
  },
  {
    permission: "complaint_types.manage",
    title: <UiText source="أنواع الشكاوى" />,
    items: [
      <UiText source="أنشئ نوع الشكوى على مستوى الهيئة التي تديرها، وفعّله ليظهر للمواطن عند اختيار تلك الهيئة." />,
      <UiText source="تأكد من أن النوع يصف موضوعاً واضحاً؛ عند نقل شكوى إلى هيئة أخرى يجب اختيار نوع تابع للهيئة الجديدة." />,
    ],
  },
  {
    permissions: ["authority.settings.manage", "files.manage"],
    title: <UiText source="الإعدادات: حدود الملفات" />,
    items: [
      <UiText source="اضبط الحدود بحسب فئات الملفات العامة: صورة، صوت، فيديو، ومستند؛ لا تحتاج إلى إعداد منفصل لكل امتداد." />,
      <UiText source="أدخل الحجم بالميغابايت لكل فئة ثم احفظ؛ لا يتجاوز الحد الأقصى للنظام 10 ميغابايت لكل ملف." />,
    ],
  },
  {
    permission: "authority.settings.manage",
    title: <UiText source="الإعدادات: الأرشفة الدورية" />,
    items: [
      <UiText source="اختر معطلة لإيقاف الأرشفة، أو أسبوعًا أو شهرًا أو ثلاثة أشهر لجدولة أرشفة الشكاوى المغلقة بعد انقضاء المدة. الأرشفة لا تحذف السجل." />,
      <UiText source="احفظ الاختيار؛ يفحص النظام الاستحقاق يوميًا، وتبقى الشكوى قابلة للمراجعة وفق صلاحيات الحساب." />,
    ],
  },
  {
    permission: "authority.settings.manage",
    title: <UiText source="الإعدادات: التقرير الدوري" />,
    items: [
      <UiText source="اختر معطلًا أو يوميًا أو كل ثلاثة أيام أو أسبوعيًا أو شهريًا، ثم حدد نطاق التقرير والوسيلة والمستلم." />,
      <UiText source="للبريد أدخل عنوانًا صحيحًا. لتلغرام أدخل رقم المحادثة أو اسم القناة، وتأكد من إعداد البوت وإمكانية وصوله للمستلم." />,
      <UiText source="زر المحاكاة يبني التقرير ولا يرسله؛ الإرسال الفعلي يعتمد على تكوين قناة التسليم." />,
    ],
  },
  {
    permissions: ["authority.settings.manage", "branding.manage"],
    title: <UiText source="الإعدادات: الهوية البصرية والتحقق" />,
    items: [
      <UiText source="تُدار الهوية على مستوى الهيئة الرئيسية. الهوية الحالية هي الافتراضية؛ أضف هوية أخرى، عدّل ألوانها وشعارها وصورة الصفحة، ثم اختر الهوية النشطة واحفظ." />,
      <UiText source="تحقق من معاينة الشعار والألوان قبل اعتمادها، ولا ترفع ملفات لا تملك حق استخدامها." />,
      <UiText source="فعّل أو عطّل فحص صورة الهوية من تبويب التحقق. يطبق الخيار على استقبال الشكاوى ضمن الهيئة، ولا يغيّر السجلات السابقة." />,
    ],
  },
  // {
  //   permission: "rbac.manage",
  //   title: <UiText source="اللغات والترجمات والأدوار" />,
  //   items: [
  //     <UiText source="أضف لغة وحدد اتجاهها، ثم نزّل قالب تلك اللغة أو ارفع ملفها. يحتوي القالب الواحد على عبارات الواجهة وسجلات النظام القابلة للترجمة." />,
  //     <UiText source="اترك خانة الترجمة فارغة لإبقاء النص الأصلي؛ الأسماء الجديدة للهيئات والمديريات وأنواع الشكاوى تظهر كما أُدخلت حتى تُترجم." />,
  //     <UiText source="الأدوار الرئيسية ثلاثة وثابتة: مدير النظام، مدير هيئة رئيسية، وموظف شكاوى. نطاق الصلاحيات يتبع الهيئة المسندة." />,
  //   ],
  // },
  {
    permission: "audit.view",
    title: <UiText source="سجل التدقيق" />,
    items: [
      <UiText source="راجع سجل التدقيق لمعرفة نوع الإجراء وتوقيته والهدف الذي تأثر به؛ لا يحتوي السجل على كلمات المرور أو أسرار الجلسات." />,
    ],
  },
];

export function HelpPage() {
  const session = useSession();
  const visibleSections = sections.filter((section) => {
    if (section.permission) return hasPermission(session.data, section.permission);
    if (section.permissions)
      return section.permissions.some((permission) => hasPermission(session.data, permission));
    return true;
  });
  return (
    <div className="panel help-page">
      <h1>
        <UiText source="دليل المستخدم" />
      </h1>
      <p className="muted">
        <UiText source="هذا الدليل يشرح خطوات العمل الأساسية للأقسام الظاهرة في حسابك، وتتغير محتوياته بحسب صلاحياتك." />
      </p>
      {visibleSections.map((section, index) => (
        <section key={index} className="help-section">
          <h2>{section.title}</h2>
          <ul>
            {section.items.map((item, itemIndex) => (
              <li key={itemIndex}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
