export async function onRequest({request, env}) {
  const failure = (status, code, message) => Response.json({code, message}, {
    status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}
  });
  // The receiving service is isolated from account access and the application API.
  const url = new URL(request.url);
  if (url.pathname === '/api/refpro/inbound') {
    const empty = status => new Response(null,{status,headers:{'Cache-Control':'no-store'}});
    if (url.origin!=='https://ref-pro.de' || url.search || request.method!=='POST' ||
        !env.REFPRO_NOTICE || !env.REFPRO_API_TEST) return empty(404);
    const headers=new Headers();
    for(const field of ['svix-id','svix-timestamp','svix-signature']){
      const value=request.headers.get(field);
      if(!value||value.length>1024)return empty(401);
      headers.set(field,value);
    }
    if(!request.body || Number(request.headers.get('content-length'))>256*1024)return empty(413);
    try {
      // Preserve the signed raw byte stream, never forward cookies or Authorization.
      const inbound = new Request('https://notice.internal/inbound',{
        method:'POST',headers,body:request.body,duplex:'half',redirect:'error'
      });
      const result=await env.REFPRO_NOTICE.fetch(inbound);
      return empty([204,401,429,503].includes(result.status)?result.status:503);
    } catch {return empty(503)}
  }
  if (!env.REFPRO_API_TEST) {
    return failure(503, 'PAGES_BINDING_MISSING', 'In diesem Pages-Deployment fehlt die Service-Bindung REFPRO_API_TEST.');
  }
  try {
    return await env.REFPRO_API_TEST.fetch(request);
  } catch {
    return failure(502, 'PAGES_BINDING_FAILED', 'Cloudflare Pages konnte den gebundenen RefPro-Dienst nicht aufrufen.');
  }
}
