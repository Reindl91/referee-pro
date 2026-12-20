/* Shared validation, synchronization and reporting rules. */
globalThis.RefProData = (() => {
  const collections = ['games', 'receipts', 'expenses', 'rules', 'coaches', 'personalRates15', 'venues', 'personalRoutes17', 'historyImports17', 'library17'];
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
  const own = (value, key) => Object.hasOwn(value, key);
  const keysOf = (...objects) => [...new Set(objects.flatMap(Object.keys))].sort();
  const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\x00-\x1f\x7f]/.test(value) && !forbidden.has(value);
  function safeTree(value, depth = 0) {
    if (depth > 40) return false;
    if (Array.isArray(value)) return value.every(item => safeTree(item, depth + 1));
    return !plain(value) || Object.entries(value).every(([key, item]) =>
      !forbidden.has(key) && safeTree(item, depth + 1));
  }
  function easyRefLink(raw) {
    if (raw == null || typeof raw === 'string' && !raw.trim()) return '';
    const error = 'Bitte füge einen gültigen EasyRef-Kalenderlink von easyref.gamepitch.net ein oder lasse das Feld leer.';
    if (typeof raw !== 'string') throw Error(error);
    const value = raw.trim();
    if (value.length >= 2000 || !/^(?:https|webcal):\/\//i.test(value) || /[\s\\#]/.test(value)) throw Error(error);
    let url;
    try { url = new URL(value.replace(/^webcal:/i, 'https:')); }
    catch { throw Error(error); }
    if (url.protocol !== 'https:' || url.hostname !== 'easyref.gamepitch.net' ||
        url.username || url.password || url.port || url.href.length >= 2000 ||
        (url.pathname === '/' && !url.search)) throw Error(error);
    return url.href;
  }

  function taxIdentifier(raw) {
    const value = String(raw ?? '').trim();
    if (!value) return '';
    const validCharacters = /^(?:[A-Z]{2,3}[ -]?[A-Z0-9][A-Z0-9 ./-]*|[0-9][0-9 ./-]*)$/i.test(value);
    if (!validCharacters || value.length > 40 || (value.match(/\d/g) || []).length < 5) {
      throw Error('Bitte gib eine gültige Steuer-Nr. oder USt-ID ein oder lasse das Feld leer.');
    }
    return value;
  }

  const titles = Object.freeze(['Dr.','Dr. med.','Dr. med. dent.','Dr. jur.','Dr. phil.','Dr. rer. nat.','Dr. rer. pol.','Dr.-Ing.','Dr. h. c.','Dr. Dr.','Prof.','Prof. Dr.','Prof. Dr.-Ing.','PD Dr.','Dipl.-Ing.','Dipl.-Kfm.','Dipl.-Kffr.','Mag.','Mag. (FH)','Ing.']);
  const salutations = Object.freeze(['Herr','Frau']);
  const cleanTitle = value => titles.includes(value) ? value : '';
  const cleanSalutation = value => salutations.includes(value) ? value : '';
  const cleanCustomTitle = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,60) : '';
  function titledName(profile) {
    const name=String(profile?.name ?? '').trim();
    const title=cleanTitle(profile?.title17) || cleanCustomTitle(profile?.customTitle17);
    return !name || !title || name.toLocaleLowerCase('de-DE')===title.toLocaleLowerCase('de-DE') ||
      name.toLocaleLowerCase('de-DE').startsWith(title.toLocaleLowerCase('de-DE')+' ') ? name : title+' '+name;
  }

  function billingName(profile) {
    const name = titledName(profile);
    const salutation = cleanSalutation(profile?.salutation17);
    return name && salutation && !name.toLocaleLowerCase('de-DE').startsWith(salutation.toLocaleLowerCase('de-DE')+' ') ?
      salutation + ' ' + name : name;
  }

  function validPersonalRoute(route) {
    if (!validId(route.id)) return false;
    if (route.ignored === true) return true;
    const validMeasure = value => Number.isFinite(value) && value >= 0;
    const optionalMeasures = [route.outboundKm, route.inboundKm, route.minutes, route.outboundMinutes, route.inboundMinutes];
    return typeof route.name === 'string' && typeof route.originKey === 'string' && plain(route.address) &&
      validMeasure(route.totalKm) && optionalMeasures.every(value => value === null || validMeasure(value));
  }

  function cleanDb(input) {
    if (!plain(input) || !plain(input.profile) || !plain(input.rates) || !safeTree(input) ||
        ['games', 'receipts', 'rules', 'coaches'].some(key => !Array.isArray(input[key]))) {
      throw Error('Die Sicherung enthält keine gültigen RefPro-Daten.');
    }
    const result = structuredClone(input);
    for (const key of collections) {
      if (!(key in result)) continue;
      if (!Array.isArray(result[key]) || result[key].some(row => !plain(row) || (row.id != null && !validId(row.id)))) {
        throw Error('Ungültige Einträge in der Sicherung.');
      }
    }
    for (const entry of [...result.games,...result.coaches]) {
      if (entry.documents15 != null && (!Array.isArray(entry.documents15) ||
          entry.documents15.some(doc => !plain(doc) || !validId(doc.id)))) throw Error('Ungültiger Dokumentenschlüssel.');
    }
    if (result.personalRoutes17) {
      const routes = result.personalRoutes17;
      if (new Set(routes.map(route => route.id)).size !== routes.length || !routes.every(validPersonalRoute)) {
        throw Error('Ungültige persönliche Strecken in der Sicherung.');
      }
    }
    delete result.routeCache17;
    if (plain(result.ui17)) {
      delete result.ui17.routing;
      delete result.ui17.routingReuse;
    }
    for (const profile of [result.profile, ...result.receipts.map(row => row.p).filter(plain)]) {
      delete profile.routeKey;
      delete profile.workerToken;
      delete profile.debToken;
      delete profile.password;
      delete profile.currentPassword;
      delete profile.newPassword;
      if (own(profile,'customTitle17')) profile.customTitle17=cleanCustomTitle(profile.customTitle17);
      if (own(profile,'title17')) profile.title17=cleanTitle(profile.title17);
      if (own(profile,'salutation17')) profile.salutation17=cleanSalutation(profile.salutation17);
    }
    if (typeof result.profile.taxId === 'string' && result.profile.taxId.includes('@')) result.profile.taxId = '';
    if (own(result, 'calendar17')) {
      try { result.calendar17 = easyRefLink(result.calendar17); }
      catch { delete result.calendar17; }
      if (!result.calendar17) delete result.calendar17;
    }
    return result;
  }

  function equal(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
    return plain(a) && plain(b) && Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every(key => own(b, key) && equal(a[key], b[key]));
  }

  function keyed(rows, name) {
    if (!Array.isArray(rows) || !collections.includes(name) && name!=='documents15') return null;
    const entries = rows.map(row => {
      if (!plain(row)) return [];
      if (row.id) return [row.id, row];
      if (name === 'personalRates15') return [JSON.stringify([row.season, row.label, row.system, row.role]), row];
      if (name === 'venues') return [JSON.stringify([row.city, row.address]), row];
      return [];
    });
    const map = Object.fromEntries(entries.filter(entry => entry.length));
    return Object.keys(map).length === rows.length && !Object.keys(map).some(key => forbidden.has(key)) ? map : null;
  }

  // Compare sports data only inside a game. Snapshot equality elsewhere must
  // stay strict, including revision checks, finance, edits and file descriptors.
  function sameResult(a,b) {
    if (!plain(a) || !plain(b) || !Number.isInteger(a.hs) || !Number.isInteger(a.as)) return false;
    const {checked:at,...left}=a, {checked:bt,...right}=b;
    return equal(left,right);
  }

  // Missing values represent deletions. A delete racing an edit is a conflict.
  function merge(base, local, remote, decisions = {}) {
    const conflicts = [];
    function walk(before, here, there, path) {
      if (path.length === 2 && path[0] === 'db' && path[1] === 'officialAssignmentChecked17' &&
          Number.isFinite(here) && Number.isFinite(there)) return Math.max(here, there);
      if (path.length===3 && path[0]==='db' && path[1]==='games' &&
          plain(here) && plain(there) && plain(before) && !equal(here,there)) {
        const left=here.result15, right=there.result15, old=before.result15;
        if (!before.resultManual15) {
          // Prefer the stored cloud copy on a tie. Avoid uploading a timestamp
          // back and forth. A timestamp-only refresh must not mask a correction.
          if (!here.resultManual15 && !there.resultManual15 && sameResult(left,right))
            here={...here,result15:right};
          else if (!here.resultManual15 && sameResult(old,left)) here={...here,result15:old};
          else if (!there.resultManual15 && sameResult(old,right)) there={...there,result15:old};
        }
        if (here.resultManual15 || there.resultManual15 || before.resultManual15) {
          // Keep the manual flag and the result together, including deletion.
          const pair=g=>[g.result15,g.resultManual15];
          const differs=(x,y)=>!equal(pair(x),pair(y));
          if (differs(here,there) && differs(before,here) && differs(before,there)) {
            const field=[...path,'result15'], key=JSON.stringify(field);
            let chosen=here;
            if (equal(left,right) && !!here.resultManual15!==!!there.resultManual15)
              chosen=here.resultManual15 ? here : there;
            else if (decisions[key]==='remote') chosen=there;
            else if (decisions[key]!=='local')
              conflicts.push({key,path:field,local:left,remote:right,localManual:!!here.resultManual15,remoteManual:!!there.resultManual15});
            const copy=g=>{
              const updated={...g};
              for (const k of ['result15','resultManual15']) {
                if (own(chosen,k)) updated[k]=chosen[k];
                else delete updated[k];
              }
              return updated;
            };
            here=copy(here); there=copy(there);
          }
        }
      }
      if (equal(here, there)) return here;
      if (equal(here, before)) return there;
      if (equal(there, before)) return here;
      const name = path.at(-1);
      const atomic = path[0] === 'files' && path.length === 2 ||
        ['personalRoutes17', 'historyImports17'].includes(path[1]) && path.length === 3 ||
        path[1] === 'profile' && path[2] === 'assignmentDefaults17' && path.length === 4 ||
        ['result15', 'deb16', 'route17', 'profileRoute17', 'startAddress17'].includes(name);
      const isExistingRecord = path.length >= 3 && collections.includes(path[1]);
      if (!atomic && plain(here) && plain(there) && (plain(before) || before === undefined && !isExistingRecord)) {
        const previous = before ?? {};
        return Object.fromEntries(keysOf(previous, here, there).flatMap(key => {
          const value = walk(previous[key], here[key], there[key], [...path, key]);
          return value === undefined ? [] : [[key, value]];
        }));
      }
      const documents = path[0]==='db' && ['games','coaches'].includes(path[1]) && path.length===4 && name==='documents15';
      if (!atomic && (documents || path.length===2 && path[0]==='db' && (before!==undefined || !isExistingRecord))) {
        const a = keyed(before ?? [], name), b = keyed(here, name), c = keyed(there, name);
        if (a && b && c) {
          const order = [...new Set([...Object.keys(b), ...Object.keys(c), ...Object.keys(a)])];
          const values = order.map(key => walk(a[key], b[key], c[key], [...path, key])).filter(v => v !== undefined);
          return documents ? values.sort((left,right)=>String(left.created || '').localeCompare(right.created || '') ||
            String(left.id).localeCompare(right.id)) : values;
        }
      }
      const key = JSON.stringify(path);
      if (decisions[key] === 'local') return here;
      if (decisions[key] === 'remote') return there;
      conflicts.push({key, path, local: here, remote: there});
      return here;
    }
    return {value: walk(base, local, remote, []), conflicts};
  }

  const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
  const round = value => Math.round((value + Number.EPSILON) * 100) / 100;
  const seasonFor = date => {
    const year = +date.slice(0, 4) - (+date.slice(5, 7) < 7 ? 1 : 0);
    return year + '/' + String(year + 1).slice(-2);
  };
  function estimateMinutes(game) {
    if (number(game.route17?.minutes) !== null) return number(game.route17.minutes);
    const raw = String(game.travelTime || '').trim().toLowerCase();
    const clock = /^([0-9]+):([0-5][0-9])(?::[0-5][0-9])?$/.exec(raw);
    if (clock) return +clock[1] * 60 + +clock[2];
    const parts = /^(?:(\d+(?:[.,]\d+)?)\s*(?:stunden?|h|std\.?))?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:min(?:uten?)?\.?))?$/.exec(raw);
    if (!parts || !(parts[1] || parts[2])) return null;
    return Number((parts[1] || '0').replace(',', '.')) * 60 + Number((parts[2] || '0').replace(',', '.'));
  }

  function gameFinance(game, defaultRate = 0.30) {
    const km = game.trip17NeedsReview ? null : number(game.km);
    const gross = number(game.fee);
    const recordedTravel = number(game.actualTravel17);
    const reimbursement = number(game.travelReimbursement17);
    const rate = number(game.cost) ?? (recordedTravel === null ? number(defaultRate) ?? 0.30 : null);
    const calculatedTravel = km === null ? null : round(km * (rate ?? number(defaultRate) ?? .30));
    const travel = recordedTravel ?? calculatedTravel;
    const other = round(number(game.actualExtra) ?? 0);
    const minutes = estimateMinutes(game);
    const explicitHours = number(game.hours);
    const start = /^([0-2]\d):([0-5]\d)$/.exec(game.depart || '');
    const end = /^([0-2]\d):([0-5]\d)$/.exec(game.returnTime || '');
    const clockHours = start && end ? ((+end[1] * 60 + +end[2] - +start[1] * 60 - +start[2] + 1440) % 1440) / 60 : null;
    const hours = explicitHours > 0 ? explicitHours : clockHours > 0 ? clockHours : null;
    const afterTravel = gross === null || travel === null ? null : round(gross - travel);
    const net = afterTravel === null ? null : round(afterTravel + (reimbursement ?? 0) - other);
    return {game, km, gross, rate, travel, recordedTravel, calculatedTravel, reimbursement, afterTravel, other, minutes, hours, net,
      hourly: hours && net !== null ? round(net / hours) : null};
  }

  function summarize(rows, expenses = []) {
    const sum = (items, getter) => round(items.reduce((total, item) => total + (getter(item) ?? 0), 0));
    const gross = sum(rows, row => row.gross);
    const reimbursement = sum(rows, row => row.reimbursement);
    const travel = round(sum(rows, row => row.travel) + sum(expenses.filter(expense => expense.importTravelExpense17), expense => number(expense.amount)));
    const other = round(sum(rows, row => row.other) + sum(expenses.filter(expense => !expense.importTravelExpense17), expense => number(expense.amount)));
    const net = round(gross + reimbursement - travel - other);
    const hours = sum(rows, row => row.hours);
    const missingHours = rows.filter(row => row.hours === null).length;
    const missingGross = rows.filter(row => row.gross === null).length;
    const missingTravel = rows.filter(row => row.travel === null).length;
    return {
      count: rows.length, gross, km: sum(rows, row => row.km), minutes: sum(rows, row => row.minutes),
      travel, reimbursement, other, net, hours, missingHours, missingGross, missingTravel,
      missingMinutes: rows.filter(row => row.minutes === null).length,
      average: rows.length > missingGross ? round(gross / (rows.length - missingGross)) : null,
      hourly: hours && !missingHours && !missingGross && !missingTravel ? round(net / hours) : null
    };
  }

  function startAddress(profile) {
    return RefProAddress.fromProfile(profile.startAddress17 ? {address17:profile.startAddress17} : profile);
  }

  return {startAddress, safeTree, cleanDb, easyRefLink, taxIdentifier, titles, salutations, cleanTitle, cleanSalutation, cleanCustomTitle, titledName, billingName, equal, merge, number, round, seasonFor, estimateMinutes, gameFinance, summarize};
})();
