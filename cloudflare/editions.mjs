const immutable = /^(?:[a-f0-9]{64}\/manifest\.json|packs\/[a-f0-9]{64}\.json)$/;

export async function editionResponse(request, env) {
  const path = new URL(request.url).pathname;
  const key = path.slice("/editions/".length);
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, {status: 405, headers: {Allow: "GET, HEAD"}});
  if (key !== "current.json" && !immutable.test(key)) return new Response(null, {status: 404});
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": key === "current.json" ? "no-store" : "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
  if (env.EDITIONS) {
    const object = await (request.method === "HEAD" ? env.EDITIONS.head(key) : env.EDITIONS.get(key));
    if (!object) return new Response(null, {status: 404});
    headers.set("ETag", object.httpEtag);
    headers.set("Content-Length", String(object.size));
    return new Response(object.body ?? null, {headers});
  }
  const served = await env.ASSETS.fetch(request);
  if (!served.ok) return served;
  const merged = new Headers(served.headers);
  for (const [name, value] of headers) merged.set(name, value);
  return new Response(served.body, {headers: merged});
}
