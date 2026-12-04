import test from "node:test";
import {runBrowserAudit} from "./browser-harness.mjs";

test("handcart search and city switching preserve each publisher’s material and handoff", async () => {
  await runBrowserAudit("handcart-scope-acceptance.mjs",
    "#guide?area=new-taipei&lang=zh-Hant-TW&query=手推車(鐵製)&date=2026-12-05");
});
