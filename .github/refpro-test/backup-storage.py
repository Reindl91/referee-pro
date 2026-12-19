import argparse
import base64
import re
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


PROJECTS = {"beta": "ltvfbktnretrccmqotbv", "production": "ricpnsfulcepzcseylnm"}
PROJECT = None
STORAGE = None
BUCKET = "rp-documents"
# Pin the approved public file only. Never fall back to the retired rc.6 recipient.
RECIPIENT_SHA256 = "bca7cbdd0bc148b1d77fae17782534bc15267d7afbf43ffcbad0432e531976b3"
MAX_OBJECT_BYTES = 50 * 1024 * 1024
OBJECT_PATH = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/v17/([a-f0-9]{64})")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class BackupError(Exception):
    pass


def request(opener, key, route, payload=None):
    if STORAGE != f"https://{PROJECT}.supabase.co/storage/v1" or PROJECT not in PROJECTS.values():
        raise BackupError("Unexpected Storage destination")
    headers = {"Authorization": f"Bearer {key}", "apikey": key}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    body = None if payload is None else json.dumps(payload).encode()
    req = Request(STORAGE + route, data=body)
    for name, value in headers.items():
        req.add_unredirected_header(name, value)
    return opener.open(req, timeout=30)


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
    objects = inventory(opener, key)
    if PROJECT == PROJECTS["production"] and not objects:
        raise BackupError("Unexpected empty production inventory")
    if len(objects) > 10000:
        raise BackupError("Object limit exceeded")
    manifest = {"project": PROJECT, "bucket": BUCKET, "objects": []}
    for index, (path, item) in enumerate(sorted(objects.items()), start=1):
        match = OBJECT_PATH.fullmatch(path)
        if not match:
            raise BackupError("Unexpected private object path")
        metadata = item.get("metadata") or {}
        size = metadata.get("size")
        if type(size) is not int or not 0 <= size <= MAX_OBJECT_BYTES:
            raise BackupError("Missing or invalid object size")
        if str(metadata.get("contentLength", size)) != str(size):
            raise BackupError("Conflicting object sizes")
        with request(opener, key, f"/object/authenticated/{BUCKET}/{quote(path, safe='/')}") as response:
            if response.status != 200:
                raise BackupError("Incomplete object response")
            data = response.read(size + 1)
            expected_etag = metadata.get("eTag") or metadata.get("etag")
            if expected_etag and response.headers.get("ETag", "").strip('"') != expected_etag.strip('"'):
                raise BackupError("Object changed since listing")
        if len(data) != size:
            raise BackupError("Object size did not match Storage metadata")
        checksum = hashlib.sha256(data).hexdigest()
        if checksum != match.group(1):
            raise BackupError("Object content differs from its address hash")
        member = f"objects/{index:05d}"
        add_bytes(archive, member, data)
        manifest["objects"].append({
            "id": item["id"], "name": path, "archiveMember": member, "size": size,
            "sha256": checksum, "owner_id": path.split("/")[0],
            "metadata": {k: metadata[k] for k in ("mimetype", "cacheControl", "eTag") if k in metadata},
        })
    if inventory(opener, key) != objects:
        raise BackupError("Storage changed during backup; retry with a stable source")
    add_bytes(archive, "manifest.json", json.dumps(manifest, separators=(",", ":")).encode())
    return len(objects)


def inventory(opener, key):
    items = list(list_objects(opener, key))
    result = dict(items)
    if len(items) != len(result):
        raise BackupError("Duplicate object listing")
    return result


def storage_client(mode):
    if PROJECT != PROJECTS[mode]:
        raise BackupError("Project mismatch")
    key = os.environ.pop("SUPABASE_BETA_STORAGE_KEY" if mode == "beta" else "SUPABASE_PRODUCTION_STORAGE_KEY", "")
    if not key:
        raise BackupError("Missing protected Storage secret")
    # Codex substitutes the opaque HTTP binding only on its allowed HTTPS route.
    # Its shape is not proof of authorization. Require a live private bucket check.
    proxy = (mode == "production" and "." not in key
             and re.fullmatch(r"__[!-~]*codex_secret_[!-~]+__", key))
    if not proxy:
        validate_jwt(key)
    opener = build_opener(NoRedirect())
    with request(opener, key, f"/bucket/{BUCKET}") as response:
        bucket = json.load(response)
        if (response.status != 200 or bucket.get("id") != BUCKET
                or bucket.get("name") != BUCKET or bucket.get("public") is not False):
            raise BackupError("Expected private bucket not confirmed")
    return opener, key


def validate_jwt(key):
    try:
        _, token, _ = key.split(".")
        claims = json.loads(base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)))
        if claims.get("role") != "service_role" or claims.get("ref") != PROJECT:
            raise ValueError()
    except Exception:
        raise BackupError("Storage credential does not identify the selected project") from None


def main(output, mode):
    if output.exists() or output.is_symlink():
        raise BackupError("Backup destination already exists")
    path = os.environ.get("REFPRO_BACKUP_PUBLIC_FILE")
    if not path or not Path(path).is_file():
        raise BackupError("Approved public recipient file required")
    public_bytes = Path(path).read_bytes()
    if hashlib.sha256(public_bytes).hexdigest() != RECIPIENT_SHA256:
        raise BackupError("Unapproved backup recipient")
    opener, key = storage_client(mode)
    with tempfile.TemporaryDirectory() as home, tempfile.TemporaryDirectory(dir=output.parent) as stage:
        candidate = Path(stage) / "backup.pgp"
        gpg = ["gpg", "--no-options", "--homedir", home, "--batch", "--no-tty"]
        public_key = Path(home) / "recipient.asc"
        public_key.write_bytes(public_bytes)
        process = subprocess.Popen(
            gpg + ["--trust-model", "always", "--cipher-algo", "AES256", "--recipient-file", str(public_key),
                   "--output", str(candidate), "--encrypt"],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            with tarfile.open(fileobj=process.stdin, mode="w|") as archive:
                count = export(archive, opener, key)
            process.stdin.close()
            if process.wait(timeout=30):
                raise BackupError("Encryption failed")
            os.link(candidate, output)
        except Exception:
            if process.poll() is None:
                process.kill()
            process.wait()
            raise
    print(f"Encrypted {count} {mode} objects; all content hashes match and listing remained stable.")



def verify_encrypted(source):
    # Decrypt with the operator-held private key. Plaintext is never written to disk.
    process = subprocess.Popen(["gpg", "--batch", "--decrypt", str(source)],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    found = {}
    manifest = None
    try:
        with tarfile.open(fileobj=process.stdout, mode="r|*") as archive:
            for member in archive:
                if not member.isfile() or not 0 <= member.size <= MAX_OBJECT_BYTES:
                    raise BackupError("Unexpected archive member")
                raw = archive.extractfile(member).read()
                if len(raw) != member.size:
                    raise BackupError("Truncated archive member")
                if member.name == "manifest.json":
                    if manifest is not None:
                        raise BackupError("Duplicate manifest")
                    manifest = json.loads(raw)
                elif re.fullmatch(r"objects/[0-9]{5}", member.name) and member.name not in found:
                    found[member.name] = (len(raw), hashlib.sha256(raw).hexdigest())
                else:
                    raise BackupError("Unexpected or duplicate archive member")
        # Drain the stream so GPG can finish its integrity check.
        while process.stdout.read(65536):
            pass
        process.stdout.close()
        if process.wait(timeout=30):
            raise BackupError("Archive could not be decrypted with operator key")
        if not isinstance(manifest, dict) or manifest.get("project") != PROJECT or manifest.get("bucket") != BUCKET:
            raise BackupError("Archive project mismatch")
        expected = {}
        paths = set()
        for row in manifest["objects"]:
            match = OBJECT_PATH.fullmatch(row["name"])
            owner = row["name"].split("/")[0]
            if (not match or match.group(1) != row["sha256"] or row["name"] in paths
                    or row["archiveMember"] in expected or row.get("owner_id", owner) != owner):
                raise BackupError("Invalid manifest entry")
            paths.add(row["name"])
            expected[row["archiveMember"]] = (row["size"], row["sha256"])
        if found != expected:
            raise BackupError("Archive data differs from manifest")
        print(f"Decrypted and verified {len(found)} objects against the encrypted manifest.")
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


if __name__ == "__main__":
    os.umask(0o077)
    try:
        parser = argparse.ArgumentParser()
        parser.add_argument("mode", choices=PROJECTS)
        parser.add_argument("output", type=Path)
        parser.add_argument("--verify", action="store_true")
        args = parser.parse_args()
        PROJECT = PROJECTS[args.mode]
        STORAGE = f"https://{PROJECT}.supabase.co/storage/v1"
        if args.verify:
            os.environ.pop("SUPABASE_PRODUCTION_STORAGE_KEY", None)
            os.environ.pop("SUPABASE_BETA_STORAGE_KEY", None)
            verify_encrypted(args.output)
        else:
            main(args.output, args.mode)
    except HTTPError as error:
        sys.exit(f"Storage backup failed (HTTP {error.code}).")
    except BackupError as error:
        sys.exit(f"Storage backup failed ({error}).")
    except Exception as error:
        sys.exit(f"Storage backup failed ({type(error).__name__}).")
