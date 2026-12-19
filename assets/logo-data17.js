globalThis.RefProLogoData = (() => {
  const maxBytes = 500_000;
  const grant = 'deb-platform';
  const clubKey = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(value);
  function asset(value) {
    if (typeof value !== 'string' || value.length > 200) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.hostname !== 'api.hockeydata.net' || url.username || url.password || url.port || url.search || url.hash ||
          !/^\/img\/icehockey\/ebel\/team-logos\/\d{1,12}\/\d{1,12}\.png$/.test(url.pathname)) return '';
      return url.href;
    } catch { return ''; }
  }
  function source(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'deb-online.live' && !url.username && !url.password && !url.port &&
        /^\/liga\/[a-z0-9\/-]+\/$/.test(url.pathname);
    } catch { return false; }
  }
  function approvedAsset(id, content) {
    if (!clubKey(id) || globalThis.RefProConfig?.clubLogos === false || content?.clubLogosEnabled === false) return '';
    const own = content?.clubs?.find(row => row?.id === id);
    if (own?.logoDisabled === true) return '';
    if (own && ['logo', 'logoApproved', 'logoAsset', 'logoGrant'].some(key => Object.hasOwn(own, key))) {
      return own.logoApproved === true && own.logoGrant === grant && source(own.logoSource) &&
        typeof own.rights === 'string' && own.rights.trim() ? asset(own.logoAsset) : '';
    }
    const entry = globalThis.RefProDebLogos?.[id];
    return source(entry?.source) ? asset(entry.asset) : '';
  }
  return {maxBytes, grant, clubKey, asset, source, approvedAsset};
})();
