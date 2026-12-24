"""Private local backups. Stop web/bot writers for DB+uploads consistency."""
from base64 import b64encode
from datetime import date, datetime, time, timezone
from decimal import Decimal
from pathlib import Path
from uuid import UUID
import hashlib
import json
import os
import shutil
import sqlite3

from sqlalchemy import MetaData, select


def _json_default(value):
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray)):
        return {"__bytes_b64__": b64encode(bytes(value)).decode("ascii")}
    return str(value)


def _dump_non_sqlite_json(engine, target_file: Path):
    metadata = MetaData()
    metadata.reflect(bind=engine)
    tables_dump = {}
    with engine.connect() as conn:
        for table_name in sorted(metadata.tables):
            table = metadata.tables[table_name]
            rows = conn.execute(select(table)).mappings().all()
            tables_dump[table_name] = [dict(row) for row in rows]
    target_file.write_text(
        json.dumps(tables_dump, ensure_ascii=False, indent=2, default=_json_default),
        encoding="utf-8",
    )


def create_backup(engine, root=Path("generated-artifacts/backups"), uploads=Path("uploads")):
    is_sqlite = engine.dialect.name == "sqlite"
    if is_sqlite and engine.url.database in (None, "", ":memory:"):
        return None

    destination = Path(root) / datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    destination.mkdir(parents=True, mode=0o700)
    os.chmod(destination, 0o700)

    if is_sqlite:
        database_file = "database.sqlite"
        database = destination / database_file
        raw = engine.raw_connection()
        try:
            with sqlite3.connect(database) as target:
                raw.driver_connection.backup(target)
        finally:
            raw.close()
    else:
        database_file = "database.json"
        database = destination / database_file
        _dump_non_sqlite_json(engine, database)

    os.chmod(database, 0o600)

    if uploads.exists():
        # Reject symlinks rather than accidentally copying data outside uploads.
        if any(path.is_symlink() for path in uploads.rglob("*")):
            raise RuntimeError("Symlink in uploads; backup stopped for manual review")
        shutil.copytree(uploads, destination / "uploads")
        for path in (destination / "uploads").rglob("*"):
            os.chmod(path, 0o700 if path.is_dir() else 0o600)

    manifest = {
        "dialect": engine.dialect.name,
        "database_file": database_file,
        "database_sha256": hashlib.sha256(database.read_bytes()).hexdigest(),
        "uploads": {},
    }
    for path in (destination / "uploads").rglob("*") if (destination / "uploads").exists() else []:
        if path.is_file():
            manifest["uploads"][str(path.relative_to(destination / "uploads"))] = hashlib.sha256(
                path.read_bytes()
            ).hexdigest()
    (destination / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return destination


def verify_backup(directory):
    directory = Path(directory)
    data = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    database_file = data.get("database_file", "database.sqlite")
    database_path = directory / database_file

    if hashlib.sha256(database_path.read_bytes()).hexdigest() != data["database_sha256"]:
        raise ValueError("Database backup checksum mismatch")

    if database_file == "database.sqlite":
        with sqlite3.connect(database_path) as db:
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("Database backup integrity failure")
    elif database_file == "database.json":
        json.loads(database_path.read_text(encoding="utf-8"))

    for name, digest in data["uploads"].items():
        path = (directory / "uploads" / name).resolve()
        if (
            not path.is_relative_to((directory / "uploads").resolve())
            or hashlib.sha256(path.read_bytes()).hexdigest() != digest
        ):
            raise ValueError("Uploads backup checksum mismatch")
    return True


def restore_to_new_directory(backup, destination):
    """Never overwrite a live database or existing folder."""
    backup, destination = Path(backup), Path(destination)
    verify_backup(backup)
    data = json.loads((backup / "manifest.json").read_text(encoding="utf-8"))
    if data.get("database_file", "database.sqlite") != "database.sqlite":
        raise ValueError("JSON export must be imported using a database restore script, not SQLite copy.")
    destination.mkdir(parents=True, exist_ok=False, mode=0o700)
    shutil.copy2(backup / "database.sqlite", destination / "database.sqlite")
    if (backup / "uploads").exists():
        shutil.copytree(backup / "uploads", destination / "uploads")
    return destination


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Private offline backup and non-overwriting restore")
    commands = parser.add_subparsers(dest="command", required=True)
    backup = commands.add_parser("create")
    backup.add_argument("--writers-stopped", action="store_true", required=True)
    restore = commands.add_parser("restore")
    restore.add_argument("backup")
    restore.add_argument("new_directory")
    arguments = parser.parse_args()
    if arguments.command == "create":
        from app.db.session import engine

        result = create_backup(engine)
        print("Backup created and verified." if result and verify_backup(result) else "No file-backed SQLite database.")
        if result:
            print(result)
    else:
        restore_to_new_directory(arguments.backup, arguments.new_directory)
        print("Restored into a new directory. No live database or uploads were overwritten.")