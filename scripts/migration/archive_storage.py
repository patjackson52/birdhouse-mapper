#!/usr/bin/env python3
"""Archive every Fairbanks storage object, its access metadata and bucket policies."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
from urllib.parse import quote
from urllib.request import build_opener, HTTPRedirectHandler, Request

from stage_database import REF, connection, query

# A single statement sees one metadata snapshot. GET may update last_accessed_at.
MANIFEST = """
SELECT jsonb_build_object(
 'buckets',coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM storage.buckets b),'[]'),
 'policies',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname)
                     FROM pg_policies p WHERE p.schemaname='storage'),'[]'),
 'objects',coalesce((SELECT jsonb_agg(to_jsonb(o)-'last_accessed_at' ORDER BY o.bucket_id,o.name)
                    FROM storage.objects o),'[]'));
"""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def checksum(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify(folder):
    manifest = json.loads((folder / "manifest.json").read_text())
    if manifest.get("project") != REF or manifest.get("version") != 1:
        raise ValueError("Unrecognized storage archive.")
    entries = manifest["objects"]
    ids = set()
    expected = {"manifest.json"}
    for index, row in enumerate(entries):
        key = (row["bucket_id"], row["name"])
        name = f"{index:08}.blob"
        expected.add(name)
        path = folder / name
        if (key in ids or path.is_symlink() or not path.is_file() or
                path.stat().st_size != row["archive_bytes"] or checksum(path) != row["archive_sha256"]):
            raise ValueError(f"Object verification failed at index {index}.")
        ids.add(key)
    if {p.name for p in folder.iterdir()} != expected:
        raise ValueError("Unexpected files in storage archive.")
    return len(entries)


def archive(output):
    db = connection(os.environ["FAIRBANKS_SOURCE_URL"], True)
    token = os.environ["FAIRBANKS_STORAGE_KEY"]
    headers = {"apikey": token, "Accept-Encoding": "identity"}
    if token.count(".") == 2:
        headers["Authorization"] = f"Bearer {token}"
    opener = build_opener(NoRedirect)
    base = f"https://{REF}.supabase.co/storage/v1/object/authenticated/"
    metadata = json.loads(query(db, MANIFEST))
    manifest = dict(metadata, version=1, project=REF, objects=[])
    for index, row in enumerate(metadata["objects"]):
        # Remote object names never become local paths.
        bucket = quote(row["bucket_id"], safe="")
        # The Storage API requires slashes for path segments. Reject ambiguous
        # paths and avoid credential-bearing redirects.
        parts = row["name"].split("/")
        if any(part in ("", ".", "..") for part in parts):
            raise ValueError(f"Unsupported object path at index {index}.")
        name = "/".join(quote(x, safe="") for x in parts)
        path = output / f"{index:08}.blob"
        request = Request(base + bucket + "/" + name, headers=headers)
        try:
            with opener.open(request, timeout=60) as response, path.open("xb") as f:
                if response.status != 200:
                    raise ValueError("Unexpected HTTP status.")
                shutil.copyfileobj(response, f, length=1024 * 1024)
                length = response.headers.get("Content-Length")
                etag = response.headers.get("ETag", "").strip('"')
        except Exception:
            raise RuntimeError(f"Download failed at object index {index}.") from None
        size = path.stat().st_size
        meta = row.get("metadata") or {}
        for expected in (length, meta.get("size"), meta.get("contentLength")):
            if expected is not None and size != int(expected):
                raise ValueError(f"Object length mismatch at index {index}.")
        source_etag = str(meta.get("eTag") or meta.get("etag") or "").strip('"')
        if source_etag and etag and source_etag != etag:
            raise ValueError(f"Object version mismatch at index {index}.")
        if re.fullmatch(r"[a-fA-F0-9]{32}", source_etag):
            with path.open("rb") as f:
                if hashlib.file_digest(f, "md5").hexdigest() != source_etag.lower():
                    raise ValueError(f"Source digest mismatch at index {index}.")
        manifest["objects"].append(dict(row, archive_bytes=size, archive_sha256=checksum(path)))
    if json.loads(query(db, MANIFEST)) != metadata:
        raise RuntimeError("Storage metadata changed during export. Repeat against a stable source.")
    (output / "manifest.json").write_text(json.dumps(manifest, sort_keys=True))
    return verify(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--verify", action="store_true", help="Recheck an existing archive offline.")
    args = parser.parse_args()
    directory = args.directory.resolve()
    if args.verify:
        count = verify(directory)
    else:
        if Path(__file__).resolve().parents[2] in (directory, *directory.parents):
            raise ValueError("Choose a private directory outside the source tree.")
        # Exclusive creation prevents overwriting a previous export.
        directory.mkdir(mode=0o700)
        try:
            count = archive(directory)
        except BaseException:
            shutil.rmtree(directory)
            raise
    print(f"Verified {count} storage objects.")


if __name__ == "__main__":
    os.umask(0o077)
    main()
