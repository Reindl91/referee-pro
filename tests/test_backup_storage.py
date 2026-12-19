"""Offline regression tests. All objects and credentials are synthetic."""
import base64
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock

SCRIPT = Path(__file__).resolve().parents[1] / ".github/refpro-test/backup-storage.py"
SPEC = importlib.util.spec_from_file_location("backup_storage", SCRIPT)
backup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(backup)
ENV = "SUPABASE_PRODUCTION_STORAGE_KEY"
MARKER = "__test_codex_secret_placeholder__"
DATA = b"private test document"
PATH = "00000000-0000-4000-8000-000000000001/v17/" + hashlib.sha256(DATA).hexdigest()


def response(data):
    result = io.BytesIO(data)
    result.status = 200
    result.headers = {"ETag": "test"}
    return result


def bucket(public=False):
    return response(json.dumps({"id": backup.BUCKET, "name": backup.BUCKET, "public": public}).encode())


class StorageTests(unittest.TestCase):
    def setUp(self):
        backup.PROJECT = backup.PROJECTS["production"]
        backup.STORAGE = f"https://{backup.PROJECT}.supabase.co/storage/v1"
        self.env = patch.dict(os.environ, {ENV: MARKER})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.client = Mock()
        factory = patch.object(backup, "build_opener", return_value=self.client)
        factory.start()
        self.addCleanup(factory.stop)
        self.objects = {PATH: {"id": "test", "metadata": {
            "size": len(DATA), "contentLength": len(DATA), "eTag": "test"}}}

    def test_proxy_private_only(self):
        self.client.open.return_value = bucket()
        backup.storage_client("production")
        req = self.client.open.call_args.args[0]
        self.assertEqual(req.full_url, backup.STORAGE + "/bucket/rp-documents")
        self.assertEqual(req.get_method(), "GET")
        self.assertNotIn(ENV, os.environ)
        self.assertFalse(req.headers)
        self.assertEqual(set(req.unredirected_hdrs), {"Authorization", "Apikey"})
        self.assertIsNone(backup.NoRedirect().redirect_request(req, None, 302, "", {}, "https://example.org"))

    def test_public_bucket_rejected(self):
        self.client.open.return_value = bucket(True)
        with self.assertRaises(backup.BackupError):
            backup.storage_client("production")

    def test_foreign_destination_rejected(self):
        backup.STORAGE = "https://example.org/storage/v1"
        with self.assertRaises(backup.BackupError):
            backup.storage_client("production")
        self.client.open.assert_not_called()

    def test_no_proxy_exception_for_beta(self):
        backup.PROJECT = backup.PROJECTS["beta"]
        backup.STORAGE = f"https://{backup.PROJECT}.supabase.co/storage/v1"
        os.environ["SUPABASE_BETA_STORAGE_KEY"] = MARKER
        with self.assertRaises(backup.BackupError):
            backup.storage_client("beta")
        self.client.open.assert_not_called()

    def test_legacy_role_and_project(self):
        for role, project, valid in (("anon", "production", False), ("service_role", "beta", False),
                                     ("service_role", "production", True)):
            payload = json.dumps({"role": role, "ref": backup.PROJECTS[project]}).encode()
            os.environ[ENV] = "test." + base64.urlsafe_b64encode(payload).decode() + ".test"
            if valid:
                self.client.open.return_value = bucket()
                backup.storage_client("production")
            else:
                with self.assertRaises(backup.BackupError):
                    backup.storage_client("production")
        self.client.open.assert_called_once()

    def test_reject_incomplete_or_changed_objects(self):
        for data, after in ((b"", self.objects), (b"x" * len(DATA), self.objects), (DATA, {})):
            self.client.open.return_value = response(data)
            with patch.object(backup, "inventory", side_effect=[self.objects, after]):
                with self.assertRaises(backup.BackupError):
                    backup.export(Mock(), self.client, MARKER)

    def test_empty_and_conflicting_size_fail_before_download(self):
        self.objects[PATH]["metadata"]["contentLength"] = 0
        for objects in ({}, self.objects):
            with patch.object(backup, "inventory", return_value=objects):
                with self.assertRaises(backup.BackupError):
                    backup.export(Mock(), self.client, MARKER)
        self.client.open.assert_not_called()

    def test_missing_or_retired_recipient_stops_before_storage(self):
        for path in ("", str(SCRIPT.with_name("backup-recipient.asc"))):
            with patch.dict(os.environ, {"REFPRO_BACKUP_PUBLIC_FILE": path}), tempfile.TemporaryDirectory() as home:
                with self.assertRaisesRegex(backup.BackupError, "recipient"):
                    backup.main(Path(home) / "backup.pgp", "production")
        self.client.open.assert_not_called()

    def test_ciphertext_only_and_no_overwrite(self):
        # Offline fixture only. No real operator file or private key in the test suite.
        fixture = SCRIPT.with_name("backup-recipient.asc")
        os.environ["REFPRO_BACKUP_PUBLIC_FILE"] = str(fixture)
        pin = patch.object(backup, "RECIPIENT_SHA256", hashlib.sha256(fixture.read_bytes()).hexdigest())
        pin.start()
        self.addCleanup(pin.stop)
        self.client.open.side_effect = [bucket(), response(DATA)]
        with tempfile.TemporaryDirectory() as home, patch.object(backup, "inventory", return_value=self.objects):
            dest = Path(home) / "backup.pgp"
            backup.main(dest, "production")
            ciphertext = dest.read_bytes()
            self.assertTrue(ciphertext)
            self.assertNotIn(DATA, ciphertext)
            self.assertEqual(list(Path(home).iterdir()), [dest])
            with self.assertRaises(backup.BackupError):
                backup.main(dest, "production")
            self.assertEqual(dest.read_bytes(), ciphertext)


if __name__ == "__main__":
    unittest.main()
