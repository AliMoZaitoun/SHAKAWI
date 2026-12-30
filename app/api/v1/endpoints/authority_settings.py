from datetime import datetime, timezone

from fastapi import APIRouter, Body, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.security import current_employee
from app.db.session import engine, get_db
from app.models.access import Directorate
from app.services import authority_settings as svc
from app.services.access import permission_scopes, require_permission

router = APIRouter()
PERMISSION = "authority.settings.manage"


def _visible_ids(actor, db):
    roots = db.query(Directorate).filter(Directorate.parent_id.is_(None)).order_by(Directorate.id).all()
    scopes = permission_scopes(actor, PERMISSION)
    if scopes is None:
        return [d.id for d in roots]
    roots_in_scope = {svc.root_directorate(db, scope).id for scope in scopes
                      if svc.root_directorate(db, scope) is not None}
    return [d.id for d in roots if d.id in roots_in_scope]


def _require(actor, directorate_id, db):
    row = db.get(Directorate, directorate_id)
    if row is None:
        raise HTTPException(404, "Authority not found")
    if row.parent_id is not None:
        raise HTTPException(422, "Settings can only be managed on a main authority")
    scopes = permission_scopes(actor, PERMISSION)
    if scopes is not None:
        roots_in_scope = {
            svc.root_directorate(db, scope).id
            for scope in scopes
            if svc.root_directorate(db, scope) is not None
        }
        if directorate_id not in roots_in_scope:
            raise HTTPException(403, "لا تملك الصلاحية المطلوبة ضمن هذا النطاق")
    return row


@router.get("/admin/authority-settings")
def list_settings(
    actor=Depends(require_permission(PERMISSION, global_only=False)),
    db: Session = Depends(get_db),
):
    result = [svc.settings_data(db, i) for i in _visible_ids(actor, db)]
    db.commit()
    return result


@router.get("/admin/authority-settings/{directorate_id}")
def read_settings(directorate_id: int, actor=Depends(current_employee), db: Session = Depends(get_db)):
    _require(actor, directorate_id, db)
    data = svc.settings_data(db, directorate_id)
    db.commit()
    return data


@router.get("/public/upload-limits/{directorate_id}")
def public_upload_limits(directorate_id: int, db: Session = Depends(get_db)):
    row = db.get(Directorate, directorate_id)
    if row is None:
        raise HTTPException(404, "Authority not found")
    root = svc.root_directorate(db, directorate_id)
    data = svc.settings_data(db, root.id) if root is not None else {}
    return {
        "directorate_id": directorate_id,
        "upload_limits": data.get("upload_limits") or {},
    }


@router.put("/admin/authority-settings/{directorate_id}")
def save_settings(directorate_id: int, payload: dict = Body(...),
                  actor=Depends(current_employee), db: Session = Depends(get_db)):
    _require(actor, directorate_id, db)
    svc.apply_settings(db, directorate_id, payload)
    db.commit()
    return svc.settings_data(db, directorate_id)


@router.post("/admin/authority-settings/{directorate_id}/auto-archive/run")
def run_archive(directorate_id: int, dry_run: bool = True,
                actor=Depends(current_employee), db: Session = Depends(get_db)):
    _require(actor, directorate_id, db)
    return svc.run_auto_archive(db, directorate_id, dry_run=dry_run)


@router.post("/admin/authority-settings/{directorate_id}/report/simulate")
def simulate_report(directorate_id: int, actor=Depends(current_employee), db: Session = Depends(get_db)):
    _require(actor, directorate_id, db)
    result = svc.simulate_report_delivery(db, directorate_id)
    db.commit()
    return result

@router.post("/admin/authority-settings/{directorate_id}/report/send")
async def send_report(directorate_id: int, actor=Depends(current_employee), db: Session = Depends(get_db)):
    _require(actor, directorate_id, db)
    return await svc.send_report_now(db, directorate_id)


@router.get("/admin/backup.zip")
def download_backup(actor=Depends(require_permission("files.manage", global_only=True))):
    data = svc.build_backup_zip(engine)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    return Response(data, media_type="application/zip", headers={
        "Content-Disposition": f'attachment; filename="backup-{stamp}.zip"',
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})