globalThis.RefProAuth = (() => {
  const config = RefProConfig;
  const modeKey = config.authStorageKey + ':remember';
  const fallback = new Map();
  function store() {
    try {
      return localStorage.getItem(modeKey) === 'no' ? sessionStorage : localStorage;
    } catch {
      return null;
    }
  }
  const storage = {
    getItem: key => store()?.getItem(key) ?? fallback.get(key) ?? null,
    setItem(key, value) {
      const current = store();
      if (current) current.setItem(key, value);
      else fallback.set(key, value);
    },
    removeItem(key) {
      store()?.removeItem(key);
      fallback.delete(key);
    }
  };
  async function storageFetch(input, init) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.pathname.startsWith('/storage/v1/object/')) return fetch(input,init);
    const controller = new AbortController();
    const previous = init?.signal || (input instanceof Request ? input.signal : null);
    const abort = () => controller.abort(previous?.reason);
    if (previous?.aborted) abort();
    else previous?.addEventListener('abort',abort,{once:true});
    const timeout = setTimeout(()=>controller.abort(),150_000);
    try { return await fetch(input,{...init,signal:controller.signal}); }
    finally { clearTimeout(timeout); previous?.removeEventListener('abort',abort); }
  }
  const client = supabase.createClient(config.supabase, config.publishableKey, {
    global:{fetch:storageFetch},
    auth: {storage, storageKey: config.authStorageKey, flowType: 'pkce', detectSessionInUrl: false}
  });
  const result = response => {
    if (response.error) throw response.error;
    return response.data;
  };
  function checked(message) {
    const translations = {
      invalid_credentials: 'E-Mail-Adresse oder Passwort ist falsch.',
      email_not_confirmed: 'Bitte bestätige zuerst deine E-Mail-Adresse.',
      over_email_send_rate_limit: 'Bitte warte einen Moment bis zur nächsten E-Mail.',
      over_request_rate_limit: 'Zu viele Anfragen. Bitte versuche es später erneut.',
      otp_expired: 'Der Link ist abgelaufen. Fordere einen neuen Link an.',
      weak_password: 'Bitte wähle ein längeres, stärkeres Passwort.',
      same_password: 'Bitte wähle ein anderes Passwort.',
      user_already_exists: 'Für diese Adresse ist bereits ein Konto vorhanden.',
      signup_disabled: 'Die Registrierung ist momentan geschlossen.',
      '42501': 'Für diesen Vorgang fehlt die Berechtigung.',
      PGRST202: 'Die Supabase-Migration für RefPro 0.17 fehlt noch.'
    };
    return translations[message?.code] ||
      (message instanceof TypeError || message?.status === 0 ? 'Der Server ist derzeit nicht erreichbar.' : null) ||
      (message?.message?.startsWith('RefPro: ') ? message.message.slice(8) : 'Der Vorgang ist fehlgeschlagen. Bitte versuche es erneut.');
  }
  const session = async () => {
    const response = await client.auth.getSession();
    if (response.data.session) return response.data.session;
    if (!navigator.onLine || response.error?.status === 0) {
      try { return JSON.parse(storage.getItem(config.authStorageKey)); } catch {}
    }
    return null;
  };
  const remember = value => localStorage.setItem(modeKey, value ? 'yes' : 'no');
  const appURL = () => new URL('./', document.baseURI).href;
  // Keep the existing Supabase allowlist target. Pages handles its redirect.
  const redirect = () => new URL('./index.html', document.baseURI).href;
  const request = async (functionName, parameters = {}) => result(await client.rpc(functionName, parameters));
  const service = async (path, body, method = body === undefined ? 'GET' : 'POST', options = {}) => {
    // A user-submitted game ID is not a switch for bulk feeds, history or manual jobs.
    // The production Worker independently requires both source approvals.
    const singleLink=config.linkLookup181===true && path==='deb/game-link' && method==='POST' &&
      typeof body?.url==='string' && RefProScheduleData.gameLink(body.url)?.url===body.url &&
      Object.keys(body).every(key=>key==='url'||key==='readOnly'&&body[key]===true);
    if ((path==='calendar' && config.easyRefOnline===false) ||
        (path.startsWith('deb/') && config.officialOnline===false && !singleLink))
      throw Error('Online-Abruf deaktiviert. Nutze die manuelle Eingabe oder eine eigene Datei.');
    const login = await session();
    if (!login) throw Error('Bitte zuerst anmelden.');
    if (options.accountId && options.accountId!==login.user?.id) throw Error('Das angemeldete Konto hat sich geändert.');
    let response;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.cacheOnly ? 8_000 : path.startsWith('deb/') ? 60_000 : path === 'route' ? 55_000 : 45_000);
    try {
      response = await fetch(new URL(config.api + path, document.baseURI), {
        method, cache: 'no-store', credentials: 'omit', redirect: 'error',
        signal: controller.signal,
        headers: {Authorization: 'Bearer ' + login.access_token, ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
          ...(options.etag ? {'If-None-Match': options.etag} : {})},
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      const error = Error('Der RefPro-Dienst ist derzeit nicht erreichbar.');
      error.code = 'REFPRO_NETWORK';
      throw error;
    } finally { clearTimeout(timeout); }
    const meta = () => ({etag:response.headers.get('ETag') || '',
      refresh:Number(response.headers.get('X-RefPro-Schedule-Refresh')) || 21_600,
      stale:response.headers.get('X-RefPro-Schedule-Stale') === '1',
      checked:Number(response.headers.get('X-RefPro-Schedule-Checked')) || 0});
    if (options.schedule && response.status === 304) return {data:null, ...meta()};
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const html = /^text\/html\b/i.test(response.headers.get('Content-Type') || '');
      const detail = html && response.ok ? 'Cloudflare Pages liefert an der API-Adresse eine Webseite. Prüfe das Pages-Deployment und die API-Route.' :
        response.ok ? 'Der RefPro-Dienst hat keine gültige JSON-Antwort geliefert.' : 'Der RefPro-Dienst antwortet mit HTTP ' + response.status + '.';
      const error = Error(data?.message || (path !== 'health' && response.ok ? 'Der RefPro-Dienst ist derzeit nicht erreichbar.' : detail));
      error.retryAfter = Number(response.headers.get('Retry-After')) || 0;
      error.status = response.status;
      error.code = data?.code || (html && response.ok ? 'PAGES_HTML_FALLBACK' : response.ok ? 'REFPRO_INVALID_JSON' : '');
      throw error;
    }
    return options.schedule ? {data, ...meta()} : data;
  };
  async function signOut() {
    try { await client.auth.signOut({scope: 'local'}); } finally {
      for (const store of [localStorage, sessionStorage]) {
        for (const key of [config.authStorageKey, config.authStorageKey + '-code-verifier', config.authStorageKey + '-user']) {
          store.removeItem(key);
        }
      }
      fallback.clear();
    }
  }
  return {client, checked, result, remember, appURL, redirect, request, session, service, signOut};
})();
