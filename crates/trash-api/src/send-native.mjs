// The APNs endpoint requires HTTP/2. Use Node's explicit HTTP/2 client when
// running under Axum. FCM uses ordinary HTTPS fetch.
import {connect} from "node:http2";

function apnsFetch(url, options) {
  const endpoint = new URL(url);
  if (!["api.sandbox.push.apple.com", "api.push.apple.com"].includes(endpoint.hostname))
    return fetch(url, options);
  const connection = connect(endpoint.origin);
  return new Promise((done, fail) => {
    let stream;
    const abort = () => { connection.destroy(); fail(Error("Provider timeout")); };
    options.signal.addEventListener("abort", abort, {once: true});
    connection.once("error", fail);
    connection.once("connect", () => {
      stream = connection.request({":method": "POST", ":path": endpoint.pathname, ...options.headers});
      stream.once("error", fail);
      const chunks = [];
      let length = 0, status;
      stream.on("response", headers => { status = headers[":status"]; });
      stream.on("data", chunk => {
        length += chunk.length;
        if (length > 8192) abort();
        else chunks.push(chunk);
      });
      stream.on("end", () => done(new Response(chunks.length ? Buffer.concat(chunks) : null, {status})));
      stream.end(options.body);
    });
  }).finally(() => connection.destroy());
}

let input = "";
for await (const chunk of process.stdin) input += chunk;
const {installation, message, credentials} = JSON.parse(input);
process.stdout.write(JSON.stringify(await nativeDeliveryResult(installation, message, credentials, apnsFetch)));
