import {createHash} from 'node:crypto';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const digest = value => createHash('sha256').update(value).digest('hex');
const hashFormat = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const emailKey = value => String(value ?? '').trim().toLowerCase();
const stable = value => JSON.stringify(value, (_key,item) => item && typeof item === 'object' && !Array.isArray(item) ?
  Object.fromEntries(Object.keys(item).sort().map(key => [key,item[key]])) : item);
const privateFile = /^v17\/([a-f0-9]{64})$/;

function checkAccount(user, preserveBlocked) {
  if (user.provider !== 'email' || !uuid.test(user.id) || !emailKey(user.email).includes('@')) return 'unsupported-identity';
  if (!hashFormat.test(user.passwordHash ?? '')) return 'unsupported-password-hash';
  if (!['beta','referee'].includes(user.role) || user.status !== (preserveBlocked ? 'blocked' : 'active')) return 'protected-role-or-status';
  if (user.confirmed !== true || user.mfa || user.pendingEmail || user.identities !== 1) return 'identity-review';
  if (!user.workspace?.db || !user.workspace.files || !Array.isArray(user.files)) return 'workspace-incomplete';
  return '';
}

function checkFiles(user) {
  const paths = new Set(), descriptors = Object.values(user.workspace.files);
  const stored = new Map(user.files.map(file => [file.path,file]));
  for (const file of user.files) {
    const prefix = user.id + '/';
    if (!file.path?.startsWith(prefix) || privateFile.exec(file.path.slice(prefix.length))?.[1] !== file.sha256 ||
        paths.has(file.path) || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256 ?? '')) return false;
    paths.add(file.path);
  }
  return descriptors.every(entry => entry?.hash && stored.get(user.id + '/v17/' + entry.hash)?.size === entry.size) &&
    user.files.every(file => descriptors.some(entry => entry.hash === file.sha256 && entry.size === file.size));
}

function fingerprint(user) {
  return digest(stable({id:user.id, email:emailKey(user.email), confirmed:Boolean(user.confirmed), passwordHash:user.passwordHash, role:user.role,
    status:user.status, permissions:user.permissions ?? {}, accessLimits:user.accessLimits ?? {},workspace:user.workspace,
    files:user.files.map(({path,size,sha256}) => [path,size,sha256]).sort()}));
}

// The adapters are deliberately server-side. No management credentials are read from this module.
export async function plan({source, target, approvedIds, preserveBlockedIds = []}) {
  const ids = [...new Set(approvedIds)];
  if (!ids.length || ids.some(id => !uuid.test(id))) throw new Error('Provide an explicit approved list of UUID v4 accounts.');
  const blocked = new Set(preserveBlockedIds);
  if ([...blocked].some(id => !ids.includes(id))) throw new Error('Blocked accounts require explicit selection.');
  if (source.environment === target.environment) throw new Error('Source and destination must be separate.');
  const accounts = [];
  for (const id of ids) {
    const user = await source.account(id);
    if (!user || user.id !== id) { accounts.push({id,state:'missing-source'}); continue; }
    const reason = checkAccount(user,blocked.has(id)) || (!checkFiles(user) ? 'invalid-file-manifest' : '');
    if (reason) { accounts.push({id,state:reason}); continue; }
    const match = await target.find(id,emailKey(user.email));
    const signature = fingerprint(user);
    const status = {targetStatus:user.status};
    if (match) {
      const resumed = match.id === id && match.migration?.signature === signature && ['copying','complete'].includes(match.migration.state);
      accounts.push({id,state:resumed ? match.migration.state : 'identity-conflict',...(resumed ? {signature,...status} : {})});
      continue;
    }
    accounts.push({id,state:'ready',...status,signature,games:user.workspace.db.games?.length ?? 0,files:user.files.length,
      bytes:user.files.reduce((sum,file) => sum + file.size,0)});
  }
  return {source:source.environment,target:target.environment,accounts};
}

const verify = (bytes,file) => Buffer.isBuffer(bytes) && bytes.length === file.size && digest(bytes) === file.sha256;
export async function simulate({source, target, approvedIds, preserveBlockedIds = [], onProgress = () => {}}) {
  if (source.isolated !== true || target.isolated !== true) throw new Error('Execution is restricted to isolated simulation adapters.');
  const report = await plan({source,target,approvedIds,preserveBlockedIds});
  for (const row of report.accounts) {
    if (!['ready','copying','complete'].includes(row.state)) continue;
    const locked = row.targetStatus === 'blocked';
    const verifyLock = async () => {
      if (locked && await target.isBlocked(row.id,row.signature) !== true)
        throw new Error('Target account must remain blocked.');
    };
    if (locked && typeof target.isBlocked !== 'function') throw new Error('Blocked status verification required.');
    if (row.state === 'complete') { await verifyLock(); continue; }
    const user = await source.account(row.id);
    if (!user || checkAccount(user,locked) || !checkFiles(user) || fingerprint(user) !== row.signature) {
      row.state = 'source-changed'; continue;
    }
    const marker = await target.reserve(user,row.signature);
    await verifyLock();
    if (marker.state === 'complete') { row.state = 'complete'; continue; }
    for (const [i,file] of user.files.entries()) {
      if (!verify(await target.read(marker,file.path),file)) {
        const bytes = await source.read(user.id,file.path);
        if (!verify(bytes,file)) throw new Error('Source file failed size or checksum verification.');
        await target.write(marker,file,bytes);
      }
      if (!verify(await target.read(marker,file.path),file)) throw new Error('Destination file failed integrity verification.');
      onProgress({step:'files',completed:i+1,total:user.files.length});
    }
    const latest = await source.account(row.id);
    if (!latest || checkAccount(latest,locked) || !checkFiles(latest) || fingerprint(latest) !== row.signature) {
      row.state = 'source-changed'; continue;
    }
    await target.complete(marker,latest,row.signature);
    await verifyLock();
    row.state = 'complete';
    onProgress({step:'complete'});
  }
  return report;
}

export async function rollbackSimulation(target, approval) {
  if (target.isolated !== true || !uuid.test(approval.id) || !/^[a-f0-9]{64}$/.test(approval.signature))
    throw new Error('Rollback requires the original simulation marker.');
  // The target must compare the original marker and current revision atomically.
  return target.rollback(approval.id,approval.signature);
}
