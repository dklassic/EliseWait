// Both files contain public identifiers. Empty configuration keeps the host
// on the browser fallback until the corresponding signing identity is known.
export function associationResponse(path, env) {
  const headers = {"Cache-Control": "public, max-age=300", "Content-Type": "application/json"};
  if (path === "/.well-known/apple-app-site-association") {
    const ids = (env.ELISE_APPLE_TEAM_IDS ?? "").split(",").filter(value => /^[A-Z0-9]{10}$/.test(value));
    if (!ids.length) return new Response(null, {status: 404});
    return Response.json({applinks: {apps: [], details: ids.map(team => ({
      appIDs: [team + ".tw.elisewait.app"], components: [{"/": "/open/*"}],
    }))}}, {headers});
  }
  const fingerprints = (env.ELISE_ANDROID_FINGERPRINTS ?? "").split(",")
    .filter(value => /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/.test(value));
  if (!fingerprints.length) return new Response(null, {status: 404});
  return Response.json([{relation: ["delegate_permission/common.handle_all_urls"],
    target: {namespace: "android_app", package_name: "tw.elisewait.app", sha256_cert_fingerprints: fingerprints}}], {headers});
}
