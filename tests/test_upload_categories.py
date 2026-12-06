"""Authority grouped upload limits and safe MIME/signature checks."""
import io
import zipfile

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from PIL import Image

import app.main  # noqa: F401
from app.db.base import Base
from app.models.access import Directorate
from app.models.authority import AuthoritySettings
from app.models.foundations import FilePolicy
from app.services.evidence import validate_files


class _FakeUpload:
    def __init__(self, filename, content_type, data):
        self.filename = filename
        self.content_type = content_type
        self.data = data

    async def read(self, limit=-1):
        return self.data[:limit]

    async def close(self):
        return None


def _upload(name, mime, data):
    return _FakeUpload(name, mime, data)


def _run_immediate(coroutine):
    """Drive the fake-file validator without creating a Windows asyncio socketpair."""
    try:
        coroutine.send(None)
    except StopIteration as result:
        return result.value
    raise AssertionError("Fake upload unexpectedly yielded control")


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        root = Directorate(name="Root")
        session.add(root)
        session.flush()
        session.add(AuthoritySettings(directorate_id=root.id, upload_limits={
            "image": 1024 * 1024, "audio": 1024 * 1024,
            "video": 1024 * 1024, "document": 1024 * 1024,
        }))
        session.add(FilePolicy(id=1, mime_limits={}, retention_enabled=False,
                               retention_days=30, retention_scope=[]))
        session.commit()
        yield session, root.id


def test_safe_text_and_docx_are_accepted(db):
    session, root_id = db
    result = _run_immediate(validate_files([_upload("note.txt", "text/plain", b"hello world")], session, root_id))
    assert result[0][1:3] == ("text/plain", ".txt")
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", "<document/>")
    result = _run_immediate(validate_files([_upload(
        "letter.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer.getvalue(),
    )], session, root_id))
    assert result[0][2] == ".docx"


def test_executables_and_mime_extension_mismatch_are_rejected(db):
    session, root_id = db
    with pytest.raises(HTTPException) as err:
        _run_immediate(validate_files([_upload("program.exe", "application/x-msdownload", b"MZ")], session, root_id))
    assert err.value.status_code == 415
    with pytest.raises(HTTPException) as err:
        _run_immediate(validate_files([_upload("wrong.pdf", "text/plain", b"hello")], session, root_id))
    assert err.value.status_code == 415


def test_identity_upload_policy_remains_image_only(db):
    session, root_id = db
    with pytest.raises(HTTPException) as err:
        _run_immediate(validate_files([_upload("note.txt", "text/plain", b"hello")], session, root_id, identity_only=True))
    assert err.value.status_code == 415
    image = io.BytesIO()
    Image.new("RGB", (3, 3), "white").save(image, format="PNG")
    result = _run_immediate(validate_files([_upload("card.png", "image/png", image.getvalue())], session, root_id, identity_only=True))
    assert result[0][1] == "image/png"
