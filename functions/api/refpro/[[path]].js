export async function onRequest({request, env}) {
  if (!env.REFPRO_API) {
    return Response.json({message: 'Der RefPro-Dienst ist noch nicht mit Cloudflare Pages verbunden.'},
      {status: 503, headers: {'Cache-Control': 'no-store'}});
  }
  return env.REFPRO_API.fetch(request);
}
