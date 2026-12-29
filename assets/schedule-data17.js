globalThis.RefProScheduleData = (() => {
  const text = (value, limit = 160) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const id = value => /^[\w.-]{1,100}$/.test(String(value ?? '')) ? String(value) : '';
  const day = value => {
    const raw = text(value);
    const parts = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
    const iso = parts ? parts[3] + '-' + parts[2].padStart(2, '0') + '-' + parts[1].padStart(2, '0') : raw;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const time = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? iso : '';
  };
  const time = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? value : '';
  const score = value => /^\d{1,3}$/.test(String(value ?? '')) ? Number(value) : null;
  const statuses = ['Geplant', 'Läuft', 'Beendet', 'Abgesagt', 'Unterbrochen', 'Verschoben', 'Abgebrochen'];
  const gameUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const divisionId = /^\d{1,15}$/;
  function gameLink(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (/^https:\/\/deb-online\.live\/\?/i.test(raw) && raw.length<=1500 && !/[\s\\#]/.test(raw)){
      const params=new URL(raw).searchParams;
      const keys=['hl_div','hl_game','hl_test'];
      if([...params.keys()].some(k=>!keys.includes(k) && !/^utm_[a-z]+$/.test(k)) ||
        keys.some(k=>params.getAll(k).length>1))return null;
      const id=params.get('hl_game'),division=params.get('hl_div'),test=params.get('hl_test');
      if(!gameUuid.test(id)||!divisionId.test(division)||test!==null&&!divisionId.test(test))return null;
      const link={id:id.toLowerCase(),division,...(test?{test}:{})};
      return {...link,url:portalLink(link)};
    }
    if (raw.length > 1500 || !/^https:\/\/deb-online\.live\/spielbericht\/?\?/i.test(raw) || /[\s\\]/.test(raw)) return null;
    const address = new URL(raw);
    if (!/^\/spielbericht\/?$/.test(address.pathname) || address.hash ||
        address.searchParams.getAll('gameId').length !== 1 || address.searchParams.getAll('divisionId').length > 1) return null;
    const gameId = address.searchParams.get('gameId');
    const division = address.searchParams.get('divisionId');
    if (!gameUuid.test(gameId) || division !== null && !divisionId.test(division)) return null;
    const params = new URLSearchParams({gameId:gameId.toLowerCase()});
    if (division) params.set('divisionId',division);
    return {id:gameId.toLowerCase(),division, url:'https://deb-online.live/spielbericht/?' + params};
  }
  function portalLink(link) {
    if(!link||!gameUuid.test(link.id)||!divisionId.test(link.division)||link.test&&!divisionId.test(link.test))return '';
    return 'https://deb-online.live/?'+new URLSearchParams({hl_div:link.division,hl_game:link.id,...(link.test?{hl_test:link.test}:{})});
  }
  function reportHref(raw){
    return portalLink(gameLink(raw))||url(raw,'report');
  }
  function linkMatches(link, row) {
    if (!row?.key?.startsWith('deb-online.live:') || row.id.toLowerCase() !== link.id) return false;
    const report=row.report && gameLink(row.report);
    if(row.report && report?.id!==link.id)return false;
    if(link.test && link.test!==report?.test)return false;
    const divisions=[report?.division];
    if(row.scheduleSource){
      if(!url(row.scheduleSource,'schedule'))return false;
      const params=new URL(row.scheduleSource).searchParams.getAll('divisionId');
      if(params.length>1)return false;
      divisions.push(...params);
    }
    const known=divisions.filter(Boolean);
    return new Set(known).size<=1 && (!link.division || known[0]===link.division);
  }
  const localOfficialId = row => row?.key === 'deb-online.live:' + row?.id && gameUuid.test(row.id) ?
    'deb-link-' + row.id.toLowerCase() : '';
  function url(raw, type) {
    try {
      const address = new URL(raw);
      if (address.protocol !== 'https:' || address.username || address.password || address.port || address.hash || address.href.length > 420) return '';
      if (address.hostname === 'deb-online.live') {
        if(type==='report' && address.pathname==='/')return gameLink(raw)?.url||'';
        if (type === 'report') return /^\/spielbericht\/?$/.test(address.pathname) &&
          address.searchParams.getAll('gameId').length === 1 && id(address.searchParams.get('gameId')) ? address.href : '';
        return /^\/(?:liga|turniere)\//.test(address.pathname) ? address.href : '';
      }
      if (['www.bev-eissport.de', 'bev-eissport.de'].includes(address.hostname) && address.pathname !== '/') return address.href;
    } catch {}
    return '';
  }
  function result(input) {
    const hs = score(input.hs), as = score(input.as);
    const status = statuses.includes(input.status) ? input.status : 'Geplant';
    const pair = value => {
      const raw = Array.isArray(value) ? value.slice(0, 2).join(':') : value && typeof value === 'object' ?
        [value.hs ?? value.home, value.as ?? value.away].join(':') : text(value);
      return /^\d{1,3}\s*:\s*\d{1,3}$/.test(raw) ? raw.replace(/\s/g, '') : '';
    };
    const rawPeriods = Array.isArray(input.periods) ? input.periods : text(input.periods, 80).replace(/^\(|\)$/g,'').split(/\s*[·,;|/]\s*/);
    const scores = rawPeriods.slice(0, 6).map(pair);
    const rawFinish = text(input.finish, 30).replace(/^n\.?\s*v\.?$/i,'OT').replace(/^(?:n\.?\s*p\.?|pen)$/i,'SO');
    const finish = {OT:'Verlängerung', SO:'Penaltyschießen', PS:'Penaltyschießen', GWS:'Penaltyschießen', REG:'Regulär'}[rawFinish.toUpperCase()] || rawFinish;
    const extra = ['Verlängerung','Penaltyschießen'].includes(finish);
    const periods = (extra ? scores.slice(0,3) : scores).filter(Boolean).join(' · ');
    const overtime = pair(input.overtime) || (finish === 'Verlängerung' || finish === 'Penaltyschießen' && scores.length >= 5 ? scores[3] || '' : '');
    const shootout = pair(input.shootout) || (finish === 'Penaltyschießen' && scores.length >= 4 ? scores.at(-1) || '' : '');
    return {hs, as, status, finish, periods, overtime, shootout, complete: input.complete === true};
  }
  // Structured roles only. No extrapolation from arbitrary notes, contacts or team officials.
  function officials(input) {
    const rows=[],seen=new Set();
    function add(person,assigned) {
      if(rows.length>=8||!person)return;
      const type=String(assigned||person.role||person.function||person.type||'').trim();
      const role=/^(hsr|schiedsrichter|hauptschiedsrichter|referee|head referee)$/i.test(type)?'HSR':
        /^(lr|lsr|linienrichter|linesman|linesperson)$/i.test(type)?'LSR':'';
      const raw=typeof person==='string'?person:person.name||[person.firstName,person.lastName].filter(Boolean).join(' ');
      if(!role||typeof raw!=='string')return;
      const name=raw.normalize('NFC').trim().replace(/^([^,]+),\s*([^,]+)$/,'$2 $1').replace(/\s+/g,' ');
      if(!/^[\p{L}][\p{L} .’'\-]{1,89}$/u.test(name)||/^(?:n\. n\.|nicht bekannt|noch offen|offen|unbekannt|tba|nn|referee|schiedsrichter|linienrichter)$/i.test(name))return;
      const k=name.toLowerCase();
      if(!seen.has(k)){seen.add(k);rows.push({name,role})}
    }
    for(const [field,role] of [['officials',''],['referees','HSR'],['linesmen','LSR'],['linespersons','LSR']])
      if(Array.isArray(input[field]))for(const p of input[field].slice(0,8))add(p,role);
    return rows;
  }
  function row(input) {
    if (!input || typeof input !== 'object') return null;
    const report = url(input.report || input.source, 'report');
    const schedule = url(input.scheduleSource, 'schedule');
    const rawId = id(input.id), gameId = gameUuid.test(rawId) ? rawId.toLowerCase() : rawId, date = day(input.date);
    const home = text(input.home), away = text(input.away);
    const league = text(input.league || input.tariff);
    const author = text(input.org, 55);
    const org = /^[\p{L}\p{N}][\p{L}\p{N} .&()-]*$/u.test(author) ? author : /\/liga\/lev\/bev\//.test(schedule) || /^BEV\b/i.test(league) ? 'BEV' :
      /^DEB\b|\b(?:Oberliga|DNL|DFEL)\b/i.test(league) || /\/liga\/(?:herren|damen)\//.test(schedule) ? 'DEB' : '';
    if (!gameId || !date || !home || !away || !report && !schedule) return null;
    const division = text(input.division, 80) || text(/\b(?:division|gruppe|pool)\s+(?:[1-9]\d?|[A-Z]|I{1,3})(?:\s+(?:Nord|Süd|Ost|West))?\b/i.exec(league)?.[0],80);
    const age = text(input.age, 20) || /\bU\s?\d{1,2}\b/i.exec([league, division].join(' '))?.[0] ||
      (/\bDNL\b/i.test(league) ? 'U20' : /\b(?:DFEL|Frauen|Damen)\b/i.test(league) ? 'Frauen' : /\b(?:Oberliga|Senioren)\b/i.test(league) ? 'Senioren' : '');
    const names = value => Array.isArray(value) ? value.slice(0, 8).map(alias => text(alias)).filter(Boolean) : [];
    const provider = new URL(report || schedule).hostname.replace(/^www\./, '');
    const crew=officials(input);
    return {...(crew.length?{officials:crew}:{}),id:gameId, key:provider + ':' + gameId, date, time:time(input.time), home, away,
      homeAliases:names(input.homeAliases), awayAliases:names(input.awayAliases), homeClub:id(input.homeClub), awayClub:id(input.awayClub),
      league, org, age:/^(?:U\s?\d{1,2}|Senioren|Frauen)$/i.test(age) ? age.toUpperCase().replace(/\s/g, '') : '',
      division, phase:text(input.phase, 80), number:text(String(input.number ?? ''), 50),
      venue:text(input.venue), city:text(input.city, 80), address:text(input.address,260), report, scheduleSource:schedule, ...result(input)};
  }
  function coverage(input) {
    const from = day(input?.from), to = day(input?.to);
    return from && to && from <= to && input.complete === true ? {from, to, complete:true} : null;
  }
  function feed(input) {
    if (!Array.isArray(input?.games) || input.games.length > 12_000) return null;
    const games = input.games.map(row).filter(Boolean);
    if (input.games.length && !games.length) return null;
    return {games, coverage:coverage(input.coverage), publishedAt:text(input.publishedAt, 40),
      ...(input.officialRolling === true ? {officialRolling:true} : {}),
      ...(Array.isArray(input.sourceStates) ? {sourceStates:input.sourceStates.slice(0,80).flatMap(source => {
        const address = url(source?.url, 'schedule');
        return address ? [{url:address, age:text(source.age,20), archivedBefore:day(source.archivedBefore), checked:Number.isFinite(source.checked) ? source.checked : 0,
          from:day(source.from), to:day(source.to), incomplete:source.incomplete === true,
          resultsChecked:Number.isFinite(source.resultsChecked) ? source.resultsChecked : 0,
          scheduleError:source.scheduleError === true, resultError:source.resultError === true, resultErrorAt:Number.isFinite(source.resultErrorAt) ? source.resultErrorAt : 0}] : [];
      })} : {})};
  }
  const berlinClock = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Europe/Berlin', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  });
  function startAt(game) {
    const date = day(game.date), start = time(game.time) || '12:00';
    if (!date) return NaN;
    const expected = Number(start.slice(0,2)) * 60 + Number(start.slice(3,5));
    let timestamp = Date.parse(`${date}T${start}:00Z`);
    for (let attempt = 0; attempt < 2; attempt++) {
      const observed = berlinClock.format(timestamp).split(':').map(Number);
      const delta = (observed[0]*60 + observed[1] - expected + 2160) % 1440 - 720;
      if (!delta) break;
      timestamp -= delta * 60_000;
    }
    return timestamp;
  }
  function expectedEndAt(game, duration) {
    if (!time(game.time)) return NaN;
    const standard=/\bOberliga\b/i.test([game.league,game.officialLeague17].join(' ')) ? 135 : 120;
    const minutes=Number.isFinite(duration) && duration>0 ? duration : standard;
    return startAt(game)+minutes*60_000;
  }
  const berlinDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',dateStyle:'short'});
  const berlinDay = now => berlinDate.format(now);
  function resultPhase(game, now=Date.now(), duration) {
    const start=time(game.time) ? startAt(game) : NaN;
    if (!Number.isFinite(start)) {
      const currentDay=berlinDay(now);
      return day(game.date) && game.date<currentDay ? 'awaiting' : 'unknown';
    }
    return now<start ? 'before' : now<expectedEndAt(game,duration) ? 'playing' : 'awaiting';
  }
  function resultCheckAt(game) {
    return time(game.time) ? startAt(game)+3*3600_000 : NaN;
  }
  // The competition results request is shared by all assignments and referees.
  function resultDue(game, last, now) {
    if (!time(game.time) || ['Beendet','Abgesagt','Abgebrochen','Verschoben'].includes(game.status)) return Infinity;
    const end = resultCheckAt(game);
    if (!Number.isFinite(end) || now > end + 7 * 86400_000) return Infinity;
    if (now < end) return end;
    if (!last || last < end) return end;
    const interval = now-end < 86400_000 ? 3600_000 : 6*3600_000;
    return last + interval;
  }
  function manualReport(value) {
    if(typeof value!=='string' || value.length>2000 || !/^https:\/\//i.test(value.trim())) return '';
    try {
      const link=new URL(value.trim());
      return link.protocol==='https:' && !link.username && !link.password ? link.href : '';
    } catch { return ''; }
  }

  return {day, time, url, row, officials, feed, coverage, gameLink, portalLink, reportHref, manualReport, linkMatches, localOfficialId, berlinDay, startAt, expectedEndAt, resultCheckAt, resultPhase, resultDue};
})();
