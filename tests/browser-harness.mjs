import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {extname, join, resolve, sep} from "node:path";

export async function runBrowserAudit(script, hash, intercept, directory = "dist", windowSize) {
    if (!/^[a-z0-9-]+\.mjs$/.test(script)) throw Error("Invalid audit script filename");
    const auditPath = "/" + script;
    const pagePath = hash ? "/__audit" : "/";
    const dist = resolve(directory);
    const shell = await readFile(join(dist, "index.html"), "utf8");
    const profile = await mkdtemp(join(tmpdir(), "trash-guide-browser-"));
    const result = Promise.withResolvers();
    const types = {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
        ".html": "text/html", ".css": "text/css", ".json": "application/json"};
    const server = createServer(async (req, res) => {
        try {
            const path = new URL(req.url, "http://localhost").pathname;
            if (path === "/__result" && req.method === "POST") {
                req.setEncoding("utf8");
                let body = "";
                for await (const chunk of req) body += chunk;
                res.end("ok");
                result.resolve(JSON.parse(body));
                return;
            }
            if (path === pagePath && req.headers["sec-fetch-dest"] === "document") {
                res.setHeader("Content-Type", "text/html; charset=utf-8");
                res.setHeader("Content-Security-Policy", "connect-src 'self'; img-src 'self' data:");
                res.end(shell.replace("</body>", '<script type="module" src="' + auditPath + '"></script></body>'));
                return;
            }
            if (intercept && await intercept(req, res, path)) return;
            const file = path === auditPath ? resolve("tests", script)
                : resolve(dist, path === "/" ? "index.html" : "." + path);
            if (path !== auditPath && !file.startsWith(dist + sep)) {
                res.writeHead(404).end();
                return;
            }
            const data = await readFile(file);
            res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
            res.end(data);
        } catch {
            res.writeHead(404).end();
        }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const chrome = process.env.CHROME_BIN || (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
    const url = "http://127.0.0.1:" + server.address().port + pagePath + hash;
    const child = spawn(chrome, ["--headless", "--disable-gpu", "--disable-background-networking",
        "--disable-dev-shm-usage", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
        "--user-data-dir=" + profile,
        ...(windowSize ? ["--window-size=" + windowSize] : []),
        ...(process.env.CI ? ["--no-sandbox"] : []), url], {stdio: "ignore"});
    const onExit = new Promise(done => child.once("close", done));
    child.once("error", result.reject);
    child.once("exit", code => result.reject(new Error("browser exited with code " + code)));
    const timer = setTimeout(() => result.reject(new Error("browser audit timed out; check dist/ and CHROME_BIN")), 45000);
    try {
        const report = await result.promise;
        if (report.error) throw Error(report.error);
        return report;
    } finally {
        clearTimeout(timer);
        child.kill();
        await onExit;
        server.closeAllConnections();
        await new Promise(done => server.close(done));
        await rm(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 50});
    }
}
