globalThis.RefProSync = (() => {
  const sizeLimit = 50 * 1024 * 1024;
  const validKey = key => typeof key === 'string' && key.length > 0 && key.length <= 600 && !/[\x00-\x1f\x7f]/.test(key) &&
    !['__proto__', 'constructor', 'prototype'].includes(key);
  const knownTypes = /^(?:application\/(?:pdf|json|octet-stream)|image\/(?:jpeg|png|gif|webp|heic|heif|avif|bmp|tiff))$/i;
  const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('');

  async function prepare(key, value) {
    if (!validKey(key)) throw Error('Ungültiger Dateiname im privaten Speicher.');
    const blob = value instanceof Blob ? value : new Blob([JSON.stringify(value)], {type: 'application/json'});
    if (blob.size > sizeLimit) throw Error('Dateien dürfen höchstens 50 MB groß sein.');
    const type = knownTypes.test(blob.type) ? blob.type : 'application/octet-stream';
    const bytes = await blob.arrayBuffer();
    if (bytes.byteLength !== blob.size) throw Error('Eine lokale Datei konnte nicht vollständig gelesen werden.');
    return {key, value, bytes, descriptor: {hash: await hash(bytes), type, size: blob.size,
      format: value instanceof Blob ? 'blob' : 'json'}};
  }

  // WebKit can fail to persist Blob objects in IndexedDB. Store a tagged byte
  // record instead, and retain read compatibility with existing Blob records.
  const storedBlob = (bytes,type) => ({__refproBytes:1,bytes,type});
  function decodeFile(value) {
    return value?.__refproBytes===1 && value.bytes instanceof ArrayBuffer &&
      typeof value.type==='string' ? new Blob([value.bytes],{type:value.type}) : value;
  }
  async function encodeFile(value) {
    return value instanceof Blob ? storedBlob(await value.arrayBuffer(),value.type) : value;
  }
  async function encodeChanges(changes) {
    return Promise.all(changes.map(async change => change.descriptor ?
      {...change,stored:await encodeFile(change.value)} : change));
  }

  function open(uid = '') {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('referee-pro-documents' + (uid ? ':' + uid : ''), uid ? 2 : undefined);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('pdf')) request.result.createObjectStore('pdf');
        if (uid && !request.result.objectStoreNames.contains('meta')) request.result.createObjectStore('meta');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function transact(uid, stores, mode, action) {
    const db = await open(uid);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(stores, mode);
      transaction.oncomplete = () => { db.close(); resolve(output?.result); };
      let requestError;
      transaction.onerror = event => { requestError = event.target?.error || transaction.error || requestError; };
      transaction.onabort = () => {
        db.close();
        const error = requestError || transaction.error;
        reject(Error('Dateispeicher nicht verfügbar.' + (error?.name ? ' (' + error.name + ')' : '')));
      };
      let output;
      try { output = action(transaction); }
      catch (error) { transaction.abort(); reject(error); }
    });
  }

  const get = async (uid, store, key) => {
    const value = await transact(uid, [store], 'readonly', tx => tx.objectStore(store).get(key));
    return store==='pdf' ? decodeFile(value) : value;
  };
  const set = (uid, store, key, value) => transact(uid, [store], 'readwrite', tx => tx.objectStore(store).put(value, key));
  const getManifest = async uid => {
    const db = await open(uid);
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta');
      const request = tx.objectStore('meta').openCursor(IDBKeyRange.bound('file:', 'file;'));
      const result = {};
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        result[cursor.key.slice(5)] = cursor.value;
        cursor.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    });
  };

  function updateDocuments(tx, changes) {
    const meta = tx.objectStore('meta');
    const pdf = tx.objectStore('pdf');
    for (const change of changes) {
      if (!change.descriptor) {
        pdf.delete(change.key);
        meta.delete('file:' + change.key);
      } else {
        pdf.put(change.stored, change.key);
        meta.put(change.descriptor, 'file:' + change.key);
      }
    }
  }

  function fileLock(uid, task) {
    return navigator.locks?.request('refpro-files-' + uid, task) ?? task();
  }

  async function file(uid, mode, key, value) {
    if (mode === 'readonly') return get(uid, 'pdf', key);
    if (!uid) {
      const stored = value ? await encodeFile(value) : undefined;
      return transact('', ['pdf'], 'readwrite', tx => value ? tx.objectStore('pdf').put(stored, key) : tx.objectStore('pdf').delete(key));
    }
    const change = value ? await prepare(key,value) : {key};
    if (value) change.stored = value instanceof Blob ? storedBlob(change.bytes,value.type) : value;
    return fileLock(uid, () => transact(uid, ['meta', 'pdf'], 'readwrite', tx => updateDocuments(tx, [change])));
  }

  async function listFiles(uid) {
    const db = await open(uid);
    return new Promise((resolve, reject) => {
      const tx = db.transaction('pdf'), result = [];
      const request = tx.objectStore('pdf').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        result.push([cursor.key, decodeFile(cursor.value)]);
        cursor.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  function snapshot(input) {
    const db = RefProData.cleanDb(input?.db);
    const files = input?.files;
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw Error('Ungültige Dateiliste.');
    for (const [key, file] of Object.entries(files)) {
      if (!validKey(key) || !/^[a-f0-9]{64}$/.test(file?.hash) ||
          !Number.isInteger(file.size) || file.size < 0 || file.size > sizeLimit ||
          !knownTypes.test(file.type) || !['blob', 'json'].includes(file.format)) throw Error('Ungültige Dateiliste.');
    }
    return {db, files};
  }

  function create({uid, empty, readDb, writeDb, canApply, status, profileChanged, filesChanged}) {
    const bucket = RefProAuth.client.storage.from('rp-documents');
    const path = file => uid + '/v17/' + file.hash;
    const uploadsInProgress = new Set(), uploadErrors = new Map();

    function describeError(error) {
      const code = Number(error.statusCode ?? error.status);
      if (code === 401 || code === 403) return 'Zugriff auf den privaten Dokumentenspeicher abgelehnt.';
      if (code === 413 || /size|storage limit|speicherlimit/i.test(error.message || '')) return 'Die Datei überschreitet das Speicherlimit.';
      if (code === 415 || /mime type/i.test(error.message || '')) return 'Das Dateiformat wurde vom Dokumentenspeicher abgelehnt.';
      return error.message?.startsWith('Eine ') ? error.message : 'Der Dokumentenspeicher konnte die Datei nicht annehmen.';
    }

    async function fileStates(keys) {
      const [manifest, base] = await Promise.all([getManifest(uid), get(uid,'meta','cloud-base')]);
      return keys.map(key => {
        const file = manifest[key];
        if (uploadsInProgress.has(key)) return {label:'Wird hochgeladen'};
        if (file && RefProData.equal(file,base?.snapshot.files[key])) return {label:'Synchronisiert'};
        const error = uploadErrors.get(key);
        if (error && RefProData.equal(error.descriptor,file)) return {label:'Upload fehlgeschlagen',detail:error.message};
        return {label:'Synchronisation ausstehend'};
      });
    }

    async function restoreDescriptors() {
      const data = readDb();
      const manifest = await getManifest(uid);
      const referenced = [...data.games.flatMap(game => Array.isArray(game.documents15) ? game.documents15.filter(doc => typeof doc?.id === 'string').map(doc => 'game15:' + doc.id) : []),
        ...data.coaches.flatMap(coach => (coach.documents15 ?? []).map(doc => 'coach15:' + doc.id)),
        ...(data.library17 ?? []).filter(row=>row.fileName).map(row=>'library17:'+row.id),
        ...data.receipts.map(row => 'receipt:' + row.id),
        ...(data.expenses ?? []).filter(row => row.attachment).map(row => 'expense:' + row.id)];
      const missing = [...new Set(referenced)].filter(key => !manifest[key]);
      if (!missing.length) return;
      await fileLock(uid, async () => {
        const added = [];
        for (const key of missing) {
          if (await get(uid,'meta','file:' + key)) continue;
          const value = await get(uid,'pdf',key);
          if (!(value instanceof Blob)) continue;
          if (value.size > sizeLimit) continue;
          const {descriptor} = await prepare(key,value);
          added.push({key,descriptor});
        }
        if (added.length) await transact(uid,['meta'],'readwrite',tx => {
          for (const {key,descriptor} of added) tx.objectStore('meta').put(descriptor,'file:' + key);
        });
      });
    }

    let running = null, timer, failures = 0, conflict = null, waitFrom = 0, cancelled = false;

    async function recover() {
      const journal = await get(uid, 'meta', 'database-journal');
      if (!journal) return true;
      if (!journal.pending) {
        // A journal written before this build contains only the database.
        writeDb(journal);
        await set(uid, 'meta', 'database-journal', null);
        return true;
      }
      const latest = RefProData.cleanDb(readDb());
      const rebased = RefProData.merge({db: journal.expected}, {db: latest}, {db: journal.database});
      if (rebased.conflicts.length) {
        await set(uid, 'meta', 'database-journal', null);
        return false;
      }
      writeDb(rebased.value.db);
      await transact(uid, ['meta'], 'readwrite', tx => {
        if (journal.acknowledged) tx.objectStore('meta').put(journal.acknowledged, 'cloud-base');
        tx.objectStore('meta').put(null, 'database-journal');
      });
      return true;
    }

    async function apply(data, revision, changes, expected) {
      const encoded = await encodeChanges(changes);
      return fileLock(uid, async () => {
        if (!RefProData.equal(await getManifest(uid), expected.files)) return false;
        await transact(uid, ['meta', 'pdf'], 'readwrite', tx => {
          updateDocuments(tx, encoded);
          tx.objectStore('meta').put({
            pending: true, database: data.db, expected: expected.db, acknowledged: {snapshot: data, revision}
          }, 'database-journal');
        });
        return recover();
      });
    }

    async function upload(key, descriptor) {
      uploadsInProgress.add(key);
      uploadErrors.delete(key);
      filesChanged?.();
      try {
        const value = await get(uid, 'pdf', key);
        if (value === undefined) throw Error('Eine lokale Datei fehlt. Bitte prüfe die Sicherheitskopie.');
        const prepared = await prepare(key, value);
        if (!RefProData.equal(prepared.descriptor, descriptor)) throw Error('Eine Datei wurde während des Abgleichs geändert.');
        // Raw bytes use the standard Storage upload path without a multipart Blob wrapper.
        const {error} = await bucket.upload(path(descriptor), prepared.bytes, {upsert:false, contentType:descriptor.type, cacheControl:'0'});
        if (error) {
          if (![409,'409'].includes(error.statusCode) && error.status !== 409 && error.error !== 'Duplicate') throw error;
          await downloadFile(key,descriptor);
        }
      } catch (error) {
        uploadErrors.set(key,{descriptor,message:describeError(error)});
        throw error;
      } finally {
        uploadsInProgress.delete(key);
        filesChanged?.();
      }
    }

    async function downloadFile(key, descriptor) {
      // Private documents must be fetched from the origin rather than a previously authorized CDN response.
      const blob = RefProAuth.result(await bucket.download(path(descriptor),{cacheNonce:crypto.randomUUID()}));
      if (blob.size !== descriptor.size || await hash(await blob.arrayBuffer()) !== descriptor.hash) {
        throw Error('Eine Cloud-Datei ist unvollständig. Der Abgleich wird wiederholt.');
      }
      const value = descriptor.format === 'json' ? JSON.parse(await blob.text()) : blob.slice(0, blob.size, descriptor.type);
      if (descriptor.format === 'json' && !RefProData.safeTree(value)) throw Error('Ungültige Dokumentendaten.');
      return {key, descriptor, value};
    }

    async function current() {
      return {db: RefProData.cleanDb(readDb()), files: await getManifest(uid)};
    }

    async function sync(review) {
      await recover();
      const profile = await RefProAuth.request('rp17_profile');
      profileChanged(profile);
      if (profile?.status !== 'active') return;
      if (!canApply()) return; // Keep database-backed editors in control of their drafts.
      await restoreDescriptors();
      for (let attempt = 0; attempt < 3; attempt++) {
        const local = await current();
        const base = await get(uid, 'meta', 'cloud-base');
        const cloud = await RefProAuth.request('rp17_pull');
        const remote = cloud.snapshot ? snapshot(cloud.snapshot) : (base?.snapshot ?? empty);
        let decisions = {};
        if (review && review.revision === cloud.revision && RefProData.equal(review.local, local)) decisions = review.decisions;
        const merged = RefProData.merge(base?.snapshot ?? empty, local, remote, decisions);
        if (merged.conflicts.length) {
          conflict = {revision: cloud.revision, local, conflicts: merged.conflicts};
          status('conflict', 'Gleichzeitige Änderungen benötigen deine Auswahl.');
          return;
        }
        const data = snapshot(merged.value);
        if (!canApply()) return;
        const changes = [];
        const remoteHashes = new Set(Object.values(remote.files).map(file => file.hash));
        const uploads = new Set();
        for (const [key, descriptor] of Object.entries(data.files)) {
          if (!RefProData.equal(local.files[key], descriptor)) changes.push(await downloadFile(key, descriptor));
          if (!remoteHashes.has(descriptor.hash) && !uploads.has(descriptor.hash)) {
            await upload(key, descriptor);
            uploads.add(descriptor.hash);
          }
        }
        for (const key of Object.keys(local.files)) if (!(key in data.files)) changes.push({key});
        if (!canApply() || !RefProData.equal(local, await current())) {
          schedule(1000);
          return;
        }
        let revision = cloud.revision;
        if (!RefProData.equal(data, remote)) {
          const pushed = await RefProAuth.request('rp17_push', {p_revision: revision, p_snapshot: data});
          if (pushed.conflict) continue;
          revision = pushed.revision;
          const kept = new Set(Object.values(data.files).map(file => file.hash));
          if ([...remoteHashes].some(hash => !kept.has(hash))) {
            // The committed manifest is authoritative. The scheduled Worker retries if this request fails.
            RefProAuth.service('documents/cleanup', {}).catch(() => {});
          }
        }
        if (!canApply() || !RefProData.equal(local, await current())) {
          // Incorporate the acknowledged write before the next retry. A genuine overlapping edit still opens review.
          const latest = await current();
          const rebased = RefProData.merge(local, latest, data);
          if (!rebased.conflicts.length && RefProData.equal(rebased.value, latest)) {
            await set(uid, 'meta', 'cloud-base', {snapshot: data, revision});
          }
          schedule(1000);
          return;
        }
        if (changes.length || !RefProData.equal(local.db, data.db)) {
          if (!(await apply(data, revision, changes, local))) {
            schedule(1000);
            return;
          }
        } else if (!base || base.revision !== revision || !RefProData.equal(base.snapshot, data)) {
          await set(uid, 'meta', 'cloud-base', {snapshot: data, revision});
        }
        failures = 0;
        conflict = null;
        status('ok', 'Abgeglichen · ' + new Date().toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'}));
        return;
      }
      throw Error('Auf einem anderen Gerät wird gerade gespeichert. Der Abgleich wird wiederholt.');
    }

    function run(review, force = false) {
      if (cancelled || running) return running;
      if (!navigator.onLine) { status('offline', 'Offline · Änderungen bleiben auf diesem Gerät.'); return; }
      if (!force && Date.now() < waitFrom) return;
      status('working', 'Gleiche Daten ab …');
      const work = () => sync(review);
      running = (navigator.locks?.request('refpro-sync-' + uid, work) ?? work()).catch(error => {
        if (error.code === '42501' || Number(error.status ?? error.statusCode) === 401 || Number(error.status ?? error.statusCode) === 403) {
          RefProAuth.request('rp17_profile').then(profileChanged).catch(() => {});
        }
        const delay = Math.min(300_000, 5000 * 2 ** Math.min(failures++, 6));
        waitFrom = Date.now() + delay;
        const message = error instanceof Error && !('code' in error) && !('status' in error)
          ? error.message : RefProAuth.checked(error);
        status('error', message + ' Der Abgleich wird wiederholt.');
        schedule(delay + 100);
      }).finally(() => { running = null; filesChanged?.(); });
      return running;
    }

    function schedule(delay = 1200) {
      clearTimeout(timer);
      if (!cancelled) timer = setTimeout(() => run(), Math.max(delay, waitFrom - Date.now() + 50));
    }

    async function importData(database, files, expected) {
      if (running) await running;
      const clean = RefProData.cleanDb(database);
      const changes = [];
      for (const [key, value] of files) {
        if (!validKey(key)) throw Error('Ungültiger Dateiname im privaten Speicher.');
        if (value === undefined) changes.push({key});
        else {
          const {descriptor} = await prepare(key, value);
          changes.push({key,value,descriptor});
        }
      }
      const encoded = await encodeChanges(changes);
      const execute = () => fileLock(uid, async () => {
        const latest = RefProData.cleanDb(readDb());
        const merged = RefProData.merge({db: expected}, {db: latest}, {db: clean});
        if (merged.conflicts.length) throw Error('Das Konto wurde in einem anderen Tab geändert. Lade die Daten neu und prüfe den Import erneut.');
        await transact(uid, ['meta', 'pdf'], 'readwrite', tx => {
          updateDocuments(tx, encoded);
          tx.objectStore('meta').put({pending: true, database: merged.value.db, expected: latest}, 'database-journal');
        });
        if (!(await recover())) throw Error('Eine gleichzeitige lokale Änderung benötigt eine erneute Prüfung des Imports.');
      });

      if (navigator.locks) await navigator.locks.request('refpro-sync-' + uid, execute);
      else await execute();
      schedule();
    }

    return {
      run, schedule, recover, importData, fileStates,
      get conflict() { return conflict; },
      resolve(decisions) { if (conflict) return run({...conflict, decisions}, true); },
      stop() { cancelled = true; clearTimeout(timer); }
    };
  }
  return {create, open, file, listFiles, hash, validKey, sizeLimit};
})();
