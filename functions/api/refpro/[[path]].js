export async function onRequest({request, env}) {
  const failure = (status, code, message) => Response.json({code, message}, {
    status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}
  });
  if (!env.REFPRO_API_TEST) {
    return failure(503, 'PAGES_BINDING_MISSING', 'In diesem Pages-Deployment fehlt die Service-Bindung REFPRO_API_TEST.');
  }
  try {
    return await env.REFPRO_API_TEST.fetch(request);
  } catch {
    return failure(502, 'PAGES_BINDING_FAILED', 'Cloudflare Pages konnte den gebundenen RefPro-Dienst nicht aufrufen.');
  }
}
