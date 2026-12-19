# Read-only Storage backup for the closed RefPro release

For 0.18.0 use the private backup process with the current browser-generated public recipient. The original rc.6 recipient is retired. Never trigger the old beta backup workflow for a final export. Other branches may still use the old recipient. This branch refuses new Storage exports without the approved public file. Historical archives and the verification path are unchanged.

The read-only helper lists the entire private bucket, verifies sizes and SHA-256 against the content-addressed paths, checks for concurrent changes and outputs encrypted data. For standalone export set REFPRO_BACKUP_PUBLIC_FILE to the protected path of the approved public ASC file outside Git. Its exact bytes are pinned by SHA-256. A mismatch stops the export before any Storage request. Never change the pin merely to make a run pass. Keep the private key and password exclusively with the operator.

Production is intentionally excluded from beta CI. Use the protected production environment variable SUPABASE_PRODUCTION_STORAGE_KEY. The operator can supply a legacy service_role JWT locally. In Codex Cloud, bind the HTTP secret only to the production Supabase hostname. Leave the proxy placeholder intact. Never paste the value into chat, a file, the repository or shell history.

The helper checks the role and project claims of direct JWTs. Only production accepts the Codex HTTP placeholder. The proxy supplies the credential to the fixed HTTPS origin. The helper requires an authenticated response for the expected private bucket, blocks redirects, then uses the read-only list API and authenticated downloads. The Storage list endpoint uses POST to query the listing. The placeholder itself proves no permissions. Check completeness independently against a trusted database inventory.

Choose a new private destination on a filesystem that supports hard links. Rehearse restoration with the offline browser tool. Check the operator-signed receipt for the exact final archive digests. No installation on the operator computer is required.

Only after an authorized write freeze, export fresh databases and files from both environments at the same cutoff, including schema, privileges, Auth and configuration recovery information. Reconcile inventories and restore in isolation before any target writes. A successful export alone does not establish recoverability.

### Inventory reconciliation

The archive records each object's ID, original path, size, SHA-256, owner from the path prefix and selected Storage metadata inside the ciphertext. The path alone does not authenticate the owner. Check both Storage owner fields against the prefix, Auth user and workspace. For post-cutover backups include `rp17_private.transfer_018`, `rp17_private.imported_documents_018` and `rp17_private.preserved_documents_018`. Only the three recorded server imports may have two null native fields. Use `scripts/transfer18/ownership.mjs` to verify their immutable object ID, account, hash, size and batch. Always retain native ownership checks for the original twelve files, including all nine protected files. Keep the two original null fields in the snapshot. The TAR owner and inventory use the validated application user ID. Resolve every workspace file descriptor by user, hash and size. Retain all other bucket objects too.

For comparison with the protected run report, order the objects by path in C collation. Hash the UTF-8 lines `id|name|size|owner_id` joined by LF without a final newline using SHA-256. Only compare with the same project and bucket. Count and byte totals alone cannot establish that the object sets agree. Keep the report, digest and detailed manifests outside Git. Verify the encrypted file checksum after copying. Run the isolated restore and check read-back before sign-off.

Run the offline helper tests from the repository root with `python3 -B tests/test_backup_storage.py`. They use synthetic inputs and a local GnuPG installation.
