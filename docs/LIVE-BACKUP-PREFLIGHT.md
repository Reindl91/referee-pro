# Read-only Storage backup before the public RefPro release

The isolated beta backup is triggered by the exact maintenance commit message `Run read-only encrypted RefPro beta Storage backup` and never deploys the app or writes to Supabase. It uses the existing protected test Storage credential and the public key from the rc.6 encrypted backup. The encryption subkey fingerprint is pinned in the script. Confirm possession of its corresponding private key before relying on the archive. Keep the key outside the repository and never paste it into chat or logs.

The backup lists all private bucket objects (including those not referenced by a current workspace), checks the size and actual SHA-256 against each content-addressed path, re-lists the source to detect concurrent changes, and writes only an encrypted archive. Download the encrypted artifact before its seven-day retention expires. Do not treat successful encryption as a restore test.

On a trusted local machine with the operator's key, verify the downloaded archive without extracting private files:

```sh
python3 .github/refpro-test/backup-storage.py beta /secure/location/refpro-rc9-storage.tar.pgp --verify
```

Production is intentionally NOT backed up by the beta CI. On a trusted operator machine, provide the existing production service_role JWT through a protected local environment variable SUPABASE_PRODUCTION_STORAGE_KEY (never add it to the beta environment, repository, chat or shell history). Confirm the public key recipient first. Run:

```sh
python3 .github/refpro-test/backup-storage.py production /secure/location/refpro-production-storage.tar.pgp
python3 .github/refpro-test/backup-storage.py production /secure/location/refpro-production-storage.tar.pgp --verify
```

These commands read files only; they do not upload, delete, migrate, or deploy. A separate verified consistent database/schema/Auth backup and a restore to an isolated hosted environment are still necessary. Repeat after final write freeze; reconcile inventory with the DB snapshot at the same cutoff. No production migration is authorized by this backup procedure.
