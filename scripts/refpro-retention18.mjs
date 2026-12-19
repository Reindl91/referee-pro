// Read-only, for a private directory of sealing receipts and its delivery/ folder.
// Do not infer an expiry from a copied file's modification time. Never unlink data.
import {readFile,readdir,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export function auditReceipt(receipt,name,bytes,now=Date.now()) {
  const created=Date.parse(receipt.when);
  if (!Number.isFinite(created) || new Date(created).toISOString()!==receipt.when || created>now ||
      receipt.file!==name || receipt.bytes!==bytes.length ||
      receipt.sha256!==createHash('sha256').update(bytes).digest('hex')) throw Error('Unverified receipt');
  const due=created+30*86400000;
  return {reviewBy:new Date(due).toISOString(),status:now>=due?'overdue':'pending'};
}
export async function inventory(root) {
  const dir=join(root,'delivery');
  const counts={verified:0,pending:0,overdue:0,unverified:0,legacyOrExternal:0,otherContainers:0};
  const deadlines=[];
  for (const name of await readdir(dir)) {
    if (/\.(zip|html)$/i.test(name)) {counts.otherContainers++;continue;}
    if (!name.endsWith('.pgp')) continue;
    if (!/^RefPro-(?:(?:Stand|Bereit)-\d+-)?(?:production|beta)[.-](?:database\.json|storage\.tar)\.pgp$/.test(name)) {
      if (/database|storage|backup|rp-documents/i.test(name)) counts.legacyOrExternal++;
      continue;
    }
    try {
      const path=join(dir,name),meta=join(root,name+'.json');
      if (!(await lstat(path)).isFile() || !(await lstat(meta)).isFile()) throw Error();
      const row=auditReceipt(JSON.parse(await readFile(meta,'utf8')),name,await readFile(path));
      counts.verified++;
      counts[row.status]++;
      deadlines.push(row.reviewBy);
    } catch {counts.unverified++;}
  }
  return {...counts,reviewByUTC:deadlines.sort()};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length!==3) throw Error('Private receipt directory required');
  const report=await inventory(resolve(process.argv[2]));
  console.log(JSON.stringify(report));
  if (!report.verified || report.overdue || report.unverified || report.legacyOrExternal) process.exitCode=2;
}
