(() => {
  const cacheName = 'rp17-authenticated-club-logos';
  const logoSelector = '[data-logo-club][data-logo-asset]';
  const seen = new WeakSet();
  const requested = new Map(), known = new Map(), blocked = new Map();
  let cacheTask, flushTimer, inFlight = false;

  function cache() {
    cacheTask ??= typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(cacheName).catch(() => null);
    return cacheTask;
  }
  const cacheKey = id => new URL('./data/club-logo-cache/' + id, document.baseURI).href;

  function usable(row, asset) {
    return row?.asset === asset && Number.isFinite(row.until) && row.until > Date.now() && RefProClubs.safeLogo(row.data);
  }

  function fill(node, logo) {
    if (!RP17.active() || !node.isConnected || !usable(logo, node.dataset.logoAsset)) return;
    if (node.querySelector('img')?.src === logo.data) return;
    const image = document.createElement('img');
    image.width = image.height = 34;
    image.alt = '';
    image.decoding = 'async';
    image.onerror = () => image.remove();
    image.src = logo.data;
    node.querySelector('img')?.remove();
    node.append(image);
  }

  function schedule() {
    if (!inFlight && !flushTimer && requested.size) flushTimer = setTimeout(flush, 75);
  }

  async function flush() {
    flushTimer = null;
    if (!RP17.active()) { requested.clear(); return; }
    for (const [id, source] of requested) {
      const logo = known.get(id);
      if (usable(logo, source) && logo.refresh > Date.now()) requested.delete(id);
    }
    const batch = [...requested].slice(0, 8);
    if (!batch.length) return;
    inFlight = true;
    batch.forEach(([id]) => requested.delete(id));
    const completed = new Set();
    try {
      const answer = await RefProAuth.service('logos', {clubs:batch.map(([id]) => id)});
      if (!RP17.active()) return;
      const storage = await cache();
      for (const row of answer.logos || []) {
        const source = batch.find(([id]) => id === row.id)?.[1];
        if (!source || !usable(row, source)) continue;
        completed.add(row.id);
        known.set(row.id, row);
        if (storage) await storage.put(cacheKey(row.id), new Response(JSON.stringify(row))).catch(() => {});
        document.querySelectorAll(logoSelector).forEach(node => { if (node.dataset.logoClub === row.id) fill(node, row); });
      }
    } catch { /* Offline and transient failures retain cached images and placeholders. */ }
    finally {
      for (const [id, source] of batch) if (!completed.has(id)) blocked.set(source, Date.now() + 3600_000);
      inFlight = false;
      schedule();
    }
  }

  async function load(node) {
    if (!RP17.active()) return;
    const id = node.dataset.logoClub, source = node.dataset.logoAsset;
    let logo = known.get(id);
    if (!logo) {
      const storage = await cache();
      if (storage) logo = await storage.match(cacheKey(id)).then(response => response?.json()).catch(() => null);
      if (usable(logo, source)) known.set(id, logo);
    }
    if (!node.isConnected) return;
    fill(node, logo);
    if (navigator.onLine && (!usable(logo, source) || logo.refresh <= Date.now()) && !(blocked.get(source) > Date.now())) {
      requested.set(id, source);
      schedule();
    }
  }

  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      visible.unobserve(entry.target);
      load(entry.target).catch(() => {});
    }
  });
  function scan(node) {
    if (!(node instanceof Element)) return;
    for (const badge of node.matches(logoSelector) ? [node] : node.querySelectorAll(logoSelector)) {
      if (!seen.has(badge)) { seen.add(badge); visible.observe(badge); }
    }
  }
  const observer = new MutationObserver(changes => {
    for (const change of changes) for (const node of change.addedNodes) scan(node);
  });
  for (const section of ['#main', '#modal']) {
    const node = document.querySelector(section);
    if (node) { scan(node); observer.observe(node, {childList:true, subtree:true}); }
  }
})();
