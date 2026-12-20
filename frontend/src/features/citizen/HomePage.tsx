import {
  ArrowLeft,
  ArrowRight,
  Download,
  Eye,
  LockKeyhole,
  Search,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useResource } from "../../shared/api/hooks";
import type { PublicAuthority } from "../../shared/api/types";
import { setBrandAuthority, useBranding } from "../../shared/branding/Branding";
import { HeroDecoration } from "./HeroDecoration";
import { useI18n } from "../../shared/i18n/I18n";
import "./HomePage.css";

export function HomePage() {
  const { tText, lang } = useI18n();
  const [searchParams] = useSearchParams();
  const authorityId = searchParams.get("authority_id") ?? "";
  const authority = useResource<PublicAuthority>(
    authorityId
      ? `/complaints/public/authorities/${encodeURIComponent(authorityId)}`
      : "/complaints/public/authorities/0",
    lang,
    !!authorityId,
  );
  const scopeQuery = authorityId ? `?authority_id=${encodeURIComponent(authorityId)}` : "";
  const qrUrl = `/api/v1/complaints/public/submit-qr.png${scopeQuery}`;
  const qrDownloadUrl = `${qrUrl}${scopeQuery ? "&" : "?"}download=true`;
  const branding = useBranding();
  const heroArtStyle = branding?.hero_art_style ?? "flowing_lines";
  const heroImageOpacity = (branding?.hero_image_opacity ?? 85) / 100;
  const heroImageUrl = branding?.hero_image_url ?? "/static/images/citizen-home-syria-flag.jpg";

  useEffect(() => {
    setBrandAuthority(authorityId);
    return () => setBrandAuthority("");
  }, [authorityId]);

  return (
    <div className="citizen-home">
      <section className="citizen-hero" aria-labelledby="citizen-home-title">
        <div className="citizen-hero-copy">
          <div className="citizen-hero-kicker">
            <span className="citizen-kicker-rule" aria-hidden="true" />
            {tText("منصة الشكاوى الحكومية الموحدة")}
          </div>
          <h1 id="citizen-home-title">
            <span>{tText("صوتك مسموع")}</span>
            <span>{authority.data?.name ?? tText("ومسار شكواك واضح")}</span>
          </h1>
          <p className="citizen-hero-description">
            {tText(
              "قدّم شكوى بسهولة دون إنشاء حساب، واحتفظ برمز المتابعة لتعرف ما يحدث في كل خطوة.",
            )}
          </p>
          <div className="citizen-hero-actions">
            {(!authorityId || authority.data?.accepting_complaints !== false) && (
              <Link
                className="citizen-action citizen-action-primary"
                to={`/complaints/new${scopeQuery}`}
              >
                <span>{tText("تقديم شكوى")}</span>
                <Send size={19} aria-hidden="true" />
              </Link>
            )}
            <Link className="citizen-action citizen-action-secondary" to={`/track${scopeQuery}`}>
              <span>{tText("متابعة شكوى")}</span>
              <Search size={20} aria-hidden="true" />
            </Link>
          </div>
          {authorityId && authority.data && !authority.data.accepting_complaints && (
            <div className="status info" role="status">
              {tText("هذه الجهة لا تستقبل الشكاوى حاليًا.")}
            </div>
          )}
          <div className="citizen-hero-assurance">
            <ShieldCheck size={17} aria-hidden="true" />
            <span>{tText("النشر العام اختياري ويحمي بياناتك الشخصية")}</span>
          </div>
        </div>

        <div className="citizen-hero-visual">
          <img
            className="citizen-hero-photo"
            src={heroImageUrl}
            alt={tText("علم سوريا فوق مبنى أثري")}
            fetchPriority="high"
            style={{ opacity: heroImageOpacity }}
          />
          <div className="citizen-image-wash" aria-hidden="true" />
          <HeroDecoration style={heroArtStyle} />
        </div>
      </section>

      <Link className="citizen-transparency-link" to={`/public${scopeQuery}`}>
        <span className="citizen-transparency-icon">
          <Eye size={26} aria-hidden="true" />
        </span>
        <span className="citizen-transparency-copy">
          <strong>{tText("اطّلع على الشكاوى المنشورة")}</strong>
          <span>
            {tText(
              "تابع ما اختار المواطنون نشره واطّلع على تحديثاته، دون كشف هوياتهم أو مرفقاتهم.",
            )}
          </span>
        </span>
        <span className="citizen-transparency-arrow" aria-hidden="true">
          {lang === "ar" ? <ArrowLeft size={21} /> : <ArrowRight size={21} />}
        </span>
      </Link>

      {/* <section className="citizen-qr-card" aria-labelledby="citizen-qr-title">
        <div className="citizen-qr-copy">
          <strong id="citizen-qr-title">
            {tText(authorityId ? "رمز ورابط الصفحة العامة لهذه الهيئة" : "امسح الرمز لفتح نموذج تقديم الشكوى")}
          </strong>
          <span>{tText("يمكنك تنزيل رمز QR وطباعته أو مشاركته")}</span>
          {authorityId && <a href={`${window.location.origin}/${scopeQuery}`} dir="ltr">{`${window.location.origin}/${scopeQuery}`}</a>}
          <a className="btn secondary" href={qrDownloadUrl} download>
            <Download size={16} aria-hidden="true" />
            {tText("تنزيل رمز QR")}
          </a>
        </div>
        <img
          className="citizen-qr-image"
          src={qrUrl}
          alt={tText(authorityId ? "رمز QR للصفحة العامة لهذه الهيئة" : "رمز QR لفتح صفحة تقديم الشكوى")}
          width={176}
          height={176}
        />
      </section> */}

      <div className="citizen-privacy-note">
        <span className="citizen-privacy-icon">
          <LockKeyhole size={18} aria-hidden="true" />
        </span>
        <p>
          <strong>{tText("خصوصيتك محفوظة")}</strong>
          <span>{tText("معلوماتك الشخصية ومرفقاتك لا تظهر ضمن الشكاوى العامة.")}</span>
        </p>
      </div>
    </div>
  );
}
