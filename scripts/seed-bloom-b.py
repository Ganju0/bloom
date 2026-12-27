"""Create a one-time local copy, including committed WAL data. Never merge or overwrite."""
import os
from pathlib import Path
import shutil
import sqlite3

os.umask(0o077)
source = Path(os.getenv("BLOOM_A_DATA") or Path.home() / ".bloom-a").resolve(strict=True)
dest = Path(os.getenv("BLOOM_B_DATA") or Path.home() / ".bloom-b").resolve()
if dest.exists() or dest.is_relative_to(source) or not (source / "bloom.db").is_file():
    raise SystemExit("Bloom B needs a new folder outside the existing Bloom A data directory.")
staging = dest.with_name(dest.name + ".snapshot-" + str(os.getpid()))
staging.mkdir(mode=0o700)
for name in ("bloom.db", "agents.sqlite"):
    db = source / name
    if not db.is_file():
        continue
    if db.is_symlink():
        raise SystemExit("Database links are unsupported.")
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as original, sqlite3.connect(staging / name) as copy:
        original.backup(copy, pages=512)
        if copy.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise SystemExit(f"Database check failed for {name}")
    original.close()
    copy.close()
    print(name, "verified")
for name in ("media", "thumbnails", "files", "fonts"):
    folder = source / name
    if folder.is_dir() and not folder.is_symlink():
        shutil.copytree(folder, staging / name, ignore=lambda base, names: [
            n for n in names if (Path(base) / n).is_symlink()
        ])
if dest.exists():
    raise SystemExit("The destination was created during the copy. Leaving both folders alone.")
staging.rename(dest)
print("Created", dest)
