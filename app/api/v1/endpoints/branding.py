from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from uuid import uuid4

from app.db.session import get_db
from app.schemas.branding import BrandingInput
from app.services.access import check_permission, require_permission
from app.services.audit import record_event
from app.services.branding import (
    BRANDING_DIR,
    HERO_IMAGE_MAX_BYTES,
    UPLOAD_DIR,
    branding_data,
    get_brand_settings,
    remove_logo,
    safe_logo_path,
    sanitize_hero_image,
    sanitize_logo,
)

router = APIRouter()
manage = require_permission("branding.manage", global_only=True)


def _actor_id(actor):
    return actor.user.id if actor.user else None


def _settings(db, directorate_id=None):
    data = branding_data(get_brand_settings(db))
    if directorate_id is not None:
        from app.services.authority_settings import active_identity_profile, root_directorate
        from app.services.branding import safe_logo_path
        profile = active_identity_profile(db, directorate_id)
        root = root_directorate(db, directorate_id)
        if profile:
            profile_id = profile["id"]
            data["colors"] = profile["colors"]
            data["identity_name"] = profile["name"]
            data["hero_art_style"] = profile.get("hero_art_style", data["hero_art_style"])
            data["hero_image_opacity"] = profile.get("hero_image_opacity", data["hero_image_opacity"])
            if root and safe_logo_path(profile.get("logo_path")):
                data["logo_url"] = f"/api/v1/branding/authority-logo?directorate_id={root.id}&profile_id={profile_id}&v={profile.get('logo_version', 0)}"
            if root and safe_logo_path(profile.get("hero_image_path")):
                data["hero_image_url"] = f"/api/v1/branding/authority-hero-image?directorate_id={root.id}&profile_id={profile_id}&v={profile.get('hero_image_version', 0)}"
    return data


@router.get("/branding")
def public_branding(directorate_id: str | None = None, db: Session = Depends(get_db)):
    if directorate_id is not None:
        from app.services.authority_access import resolve_public_directorate
        row = resolve_public_directorate(db, directorate_id)
        directorate_id = row.id if row else None
    return _settings(db, directorate_id)


@router.get("/branding/logo")
def public_logo(v: int | None = None, db: Session = Depends(get_db)):
    row = get_brand_settings(db)
    path = safe_logo_path(row.logo_path)
    if not path:
        raise HTTPException(404, "لا يوجد شعار مخصص")
    return FileResponse(
        path,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=300, must-revalidate",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/branding/hero-image")
def public_hero_image(v: int | None = None, db: Session = Depends(get_db)):
    row = get_brand_settings(db)
    if not row.hero_image_data:
        raise HTTPException(404, "لا توجد صورة رئيسية مخصصة")
    return Response(
        content=row.hero_image_data,
        media_type=row.hero_image_mime or "image/jpeg",
        headers={
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/admin/settings/branding")
def read_branding(actor=Depends(manage), db: Session = Depends(get_db)):
    return _settings(db)


@router.put("/admin/settings/branding")
def save_branding(
    data: BrandingInput,
    actor=Depends(manage),
    db: Session = Depends(get_db),
):
    row = get_brand_settings(db)
    for key, value in data.colors.model_dump().items():
        setattr(row, key, value)
    if data.hero_art_style is not None:
        row.hero_art_style = data.hero_art_style
    if data.hero_image_opacity is not None:
        row.hero_image_opacity = data.hero_image_opacity
    row.updated_by_user_id = _actor_id(actor)
    record_event(
        db, "branding.colors_updated", "brand_settings", "1",
        actor_user_id=_actor_id(actor),
    )
    db.commit()
    return _settings(db)


@router.post("/admin/settings/branding/hero-image")
async def upload_brand_hero_image(
    file: UploadFile = File(...),
    actor=Depends(manage),
    db: Session = Depends(get_db),
):
    try:
        raw = await file.read(HERO_IMAGE_MAX_BYTES + 1)
        if len(raw) > HERO_IMAGE_MAX_BYTES:
            raise HTTPException(413, "حجم الصورة يجب ألا يتجاوز 8 ميغابايت")
        image_data, image_mime = sanitize_hero_image(raw, file.content_type)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(415, str(exc))
    finally:
        await file.close()

    row = get_brand_settings(db)
    row.hero_image_data = image_data
    row.hero_image_mime = image_mime
    row.hero_image_version += 1
    row.updated_by_user_id = _actor_id(actor)
    record_event(
        db, "branding.hero_image_updated", "brand_settings", "1",
        actor_user_id=_actor_id(actor),
    )
    db.commit()
    return _settings(db)


@router.delete("/admin/settings/branding/hero-image")
def reset_brand_hero_image(actor=Depends(manage), db: Session = Depends(get_db)):
    row = get_brand_settings(db)
    row.hero_image_data = None
    row.hero_image_mime = None
    row.hero_image_version += 1
    row.updated_by_user_id = _actor_id(actor)
    record_event(
        db, "branding.hero_image_reset", "brand_settings", "1",
        actor_user_id=_actor_id(actor),
    )
    db.commit()
    return _settings(db)


@router.post("/admin/settings/branding/logo")
async def upload_brand_logo(
    file: UploadFile = File(...),
    actor=Depends(manage),
    db: Session = Depends(get_db),
):
    try:
        raw = await file.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise HTTPException(413, "حجم الشعار يجب ألا يتجاوز 2 ميغابايت")
        logo = sanitize_logo(raw, file.content_type)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(415, str(exc))
    finally:
        await file.close()

    if UPLOAD_DIR.is_symlink():
        raise HTTPException(500, "مسار تخزين الشعار غير آمن")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    if BRANDING_DIR.is_symlink():
        raise HTTPException(500, "مسار تخزين الشعار غير آمن")
    BRANDING_DIR.mkdir(exist_ok=True)
    root = BRANDING_DIR.resolve()
    if not root.is_relative_to(UPLOAD_DIR.resolve()):
        raise HTTPException(500, "مسار تخزين الشعار غير آمن")
    path = BRANDING_DIR / f"{uuid4().hex}.png"
    old_path = get_brand_settings(db).logo_path
    try:
        path.write_bytes(logo)
        row = get_brand_settings(db)
        row.logo_path = str(path)
        row.logo_version += 1
        row.updated_by_user_id = _actor_id(actor)
        record_event(
            db, "branding.logo_updated", "brand_settings", "1",
            actor_user_id=_actor_id(actor),
        )
        db.commit()
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    remove_logo(old_path)
    return _settings(db)


@router.delete("/admin/settings/branding/logo")
def reset_brand_logo(actor=Depends(manage), db: Session = Depends(get_db)):
    row = get_brand_settings(db)
    old_path = row.logo_path
    row.logo_path = None
    row.logo_version += 1
    row.updated_by_user_id = _actor_id(actor)
    record_event(
        db, "branding.logo_reset", "brand_settings", "1",
        actor_user_id=_actor_id(actor),
    )
    db.commit()
    remove_logo(old_path)
    return _settings(db)


@router.get("/branding/authority-logo")
def public_authority_logo(directorate_id: int, profile_id: str, db: Session = Depends(get_db)):
    from app.services.authority_settings import identity_profile
    path = safe_logo_path((identity_profile(db, directorate_id, profile_id) or {}).get("logo_path"))
    if not path:
        raise HTTPException(404, "Authority logo not found")
    return FileResponse(path, media_type="image/png", headers={
        "Cache-Control": "public, max-age=300, must-revalidate",
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/branding/authority-hero-image")
def public_authority_hero_image(directorate_id: int, profile_id: str, db: Session = Depends(get_db)):
    from app.services.authority_settings import identity_profile
    profile = identity_profile(db, directorate_id, profile_id) or {}
    path = safe_logo_path(profile.get("hero_image_path"))
    if not path:
        raise HTTPException(404, "Authority hero image not found")
    mime = profile.get("hero_image_mime") or "image/jpeg"
    return FileResponse(path, media_type=mime, headers={
        "Cache-Control": "public, max-age=300, must-revalidate",
        "X-Content-Type-Options": "nosniff",
    })


def _profile_for_update(actor, db, directorate_id, profile_id):
    from app.services.authority_settings import get_settings, root_directorate, _profiles
    from app.models.access import Directorate
    authority = db.get(Directorate, directorate_id)
    root = root_directorate(db, directorate_id)
    if authority is None or root is None:
        raise HTTPException(404, "Authority not found")
    if root.id != directorate_id:
        raise HTTPException(422, "Visual identities are managed on the main authority")
    check_permission(actor, "authority.settings.manage", root.id)
    settings = get_settings(db, root.id)
    profile = next((item for item in _profiles(settings, db) if item.get("id") == profile_id), None)
    if profile is None:
        raise HTTPException(404, "Visual identity not found")
    return settings, profile


def _write_profile_asset(raw, directorate_id, profile_id, suffix):
    if UPLOAD_DIR.is_symlink() or BRANDING_DIR.is_symlink():
        raise HTTPException(500, "Branding storage path is unsafe")
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    BRANDING_DIR.mkdir(parents=True, exist_ok=True)
    root = BRANDING_DIR.resolve()
    if not root.is_relative_to(UPLOAD_DIR.resolve()):
        raise HTTPException(500, "Branding storage path is unsafe")
    path = BRANDING_DIR / f"authority-{directorate_id}-{profile_id}-{uuid4().hex}{suffix}"
    try:
        path.write_bytes(raw)
    except OSError:
        path.unlink(missing_ok=True)
        raise
    return path


@router.post("/admin/authority-settings/{directorate_id}/identity/{profile_id}/logo")
async def upload_authority_logo(directorate_id: int, profile_id: str, file: UploadFile = File(...),
                                actor=Depends(require_permission("authority.settings.manage")),
                                db: Session = Depends(get_db)):
    from app.services.authority_settings import settings_data
    try:
        raw = await file.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise HTTPException(413, "Logo exceeds 2 MiB")
        clean = sanitize_logo(raw, file.content_type)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(415, str(exc))
    finally:
        await file.close()
    settings, profile = _profile_for_update(actor, db, directorate_id, profile_id)
    path = _write_profile_asset(clean, directorate_id, profile_id, ".png")
    profile["logo_path"] = str(path)
    profile["logo_version"] = int(profile.get("logo_version", 0)) + 1
    settings.brand_profiles = list(settings.brand_profiles)
    record_event(db, "authority_brand.logo_updated", "authority_brand_profile", profile_id,
                 actor_user_id=_actor_id(actor))
    try:
        db.commit()
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    return settings_data(db, directorate_id)


@router.post("/admin/authority-settings/{directorate_id}/identity/{profile_id}/hero-image")
async def upload_authority_hero_image(directorate_id: int, profile_id: str, file: UploadFile = File(...),
                                      actor=Depends(require_permission("authority.settings.manage")),
                                      db: Session = Depends(get_db)):
    try:
        raw = await file.read(HERO_IMAGE_MAX_BYTES + 1)
        if len(raw) > HERO_IMAGE_MAX_BYTES:
            raise HTTPException(413, "Hero image exceeds 8 MiB")
        clean, mime = sanitize_hero_image(raw, file.content_type)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(415, str(exc))
    finally:
        await file.close()
    settings, profile = _profile_for_update(actor, db, directorate_id, profile_id)
    suffix = ".png" if mime == "image/png" else ".jpg"
    path = _write_profile_asset(clean, directorate_id, profile_id, suffix)
    profile["hero_image_path"] = str(path)
    profile["hero_image_mime"] = mime
    profile["hero_image_version"] = int(profile.get("hero_image_version", 0)) + 1
    settings.brand_profiles = list(settings.brand_profiles)
    record_event(db, "authority_brand.hero_updated", "authority_brand_profile", profile_id,
                 actor_user_id=_actor_id(actor))
    try:
        db.commit()
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    from app.services.authority_settings import settings_data
    return settings_data(db, directorate_id)


@router.delete("/admin/authority-settings/{directorate_id}/identity/{profile_id}/{asset}")
def reset_authority_brand_asset(directorate_id: int, profile_id: str, asset: str,
                                actor=Depends(require_permission("authority.settings.manage")),
                                db: Session = Depends(get_db)):
    if asset not in {"logo", "hero-image"}:
        raise HTTPException(404, "Brand asset not found")
    settings, profile = _profile_for_update(actor, db, directorate_id, profile_id)
    path_key = "logo_path" if asset == "logo" else "hero_image_path"
    mime_key = "hero_image_mime"
    profile.pop(path_key, None)
    if asset == "hero-image":
        profile.pop(mime_key, None)
    settings.brand_profiles = list(settings.brand_profiles)
    record_event(db, f"authority_brand.{asset}_reset", "authority_brand_profile", profile_id,
                 actor_user_id=_actor_id(actor))
    db.commit()
    from app.services.authority_settings import settings_data
    return settings_data(db, directorate_id)
