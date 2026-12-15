import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import build_opener, HTTPRedirectHandler, Request


PROJECT = "ltvfbktnretrccmqotbv"
STORAGE = f"https://{PROJECT}.supabase.co/storage/v1"
BUCKET = "rp-documents"
RECIPIENT = "79CA6E5A630A1A59DD1689D759B582181324AAA6!"
EXPECTED_OBJECTS = 8
MAX_OBJECT_BYTES = 50 * 1024 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class BackupError(Exception):
    pass


def request(opener, key, route, payload=None):
    headers = {"Authorization": f"Bearer {key}", "apikey": key}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    body = None if payload is None else json.dumps(payload).encode()
    return opener.open(Request(STORAGE + route, data=body, headers=headers), timeout=30)


def list_objects(opener, key, prefix=""):
    payload = {"prefix": prefix, "limit": 100, "offset": 0, "sortBy": {"column": "name", "order": "asc"}}
    while True:
        with request(opener, key, f"/object/list/{BUCKET}", payload) as response:
            page = json.load(response)
        if not isinstance(page, list):
            raise BackupError("Invalid Storage listing")
        for item in page:
            name = item["name"]
            if not name or name in (".", "..") or "/" in name or "\\" in name:
                raise BackupError("Invalid object name")
            path = prefix + name
            if item.get("id") is None:
                yield from list_objects(opener, key, path + "/")
            else:
                yield path, item
        if len(page) < payload["limit"]:
            break
        payload["offset"] += len(page)


def add_bytes(archive, name, data):
    entry = tarfile.TarInfo(name)
    entry.mode = 0o600
    entry.size = len(data)
    archive.addfile(entry, io.BytesIO(data))


def export(archive, opener, key):
    objects = dict(list_objects(opener, key))
    if len(objects) != EXPECTED_OBJECTS:
        raise BackupError("Unexpected number of Storage objects")
    manifest = {"project": PROJECT, "bucket": BUCKET, "objects": []}
    for index, (path, item) in enumerate(sorted(objects.items()), start=1):
        metadata = item.get("metadata") or {}
        size = metadata.get("size")
        if type(size) is not int or not 0 <= size <= MAX_OBJECT_BYTES:
            raise BackupError("Missing or invalid object size")
        with request(opener, key, f"/object/authenticated/{BUCKET}/{quote(path, safe='/')}") as response:
            data = response.read(size + 1)
            expected_etag = metadata.get("eTag") or metadata.get("etag")
            if expected_etag and response.headers.get("ETag", "").strip('"') != expected_etag.strip('"'):
                raise BackupError("Object changed since listing")
        if len(data) != size:
            raise BackupError("Object size did not match Storage metadata")
        member = f"objects/{index:03d}"
        add_bytes(archive, member, data)
        manifest["objects"].append({
            "id": item["id"], "name": path, "archiveMember": member, "size": size,
            "sha256": hashlib.sha256(data).hexdigest(),
        })
    add_bytes(archive, "manifest.json", json.dumps(manifest, separators=(",", ":")).encode())


def main(output):
    key = os.environ.pop("SUPABASE_BETA_STORAGE_KEY", "")
    if not key:
        raise BackupError("Missing protected Storage secret")
    with tempfile.TemporaryDirectory() as home:
        gpg = ["gpg", "--homedir", home, "--batch", "--no-tty"]
        public_key = Path(__file__).with_name("backup-recipient.asc")
        subprocess.run(gpg + ["--import", str(public_key)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        process = subprocess.Popen(
            gpg + ["--trust-model", "always", "--cipher-algo", "AES256", "--recipient", RECIPIENT,
                   "--output", str(output), "--encrypt"],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            with tarfile.open(fileobj=process.stdin, mode="w|") as archive:
                export(archive, build_opener(NoRedirect()), key)
            process.stdin.close()
            if process.wait(timeout=30):
                raise BackupError("Encryption failed")
        except Exception:
            if process.poll() is None:
                process.kill()
            process.wait()
            output.unlink(missing_ok=True)
            raise
    print(f"Encrypted {EXPECTED_OBJECTS} isolated objects after size and SHA-256 checks.")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main(Path(sys.argv[1]))
    except HTTPError as error:
        sys.exit(f"Storage backup failed (HTTP {error.code}).")
    except BackupError as error:
        sys.exit(f"Storage backup failed ({error}).")
    except Exception as error:
        sys.exit(f"Storage backup failed ({type(error).__name__}).")
