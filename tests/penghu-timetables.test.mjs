import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {stopMatches} from "../crates/trash-web/static/stop-preview.js";

const json = async path => JSON.parse(await readFile(path, "utf8"));
const {records} = await json("data/snapshots/penghu-reviewed-stop-schedule.json");
const index = await json("data/stop-windows/penghu.json");
const byId = new Map(records.map(row => [row.id, row]));

test("published Penghu pickup times and order follow each checked operator window", () => {
  for (const [route, entries] of Object.entries(index.routes)) {
    const published = records.filter(r => r.route_id === route && r.window_source_url);
    assert.ok(published.every(r => entries.some(entry => entry[0] === r.id)));
    const seen = new Set();
    for (const [id, prior, sequence, start, end] of entries) {
      const row = byId.get(id);
      assert.ok(row, id);
      assert.equal(row.route_id, route);
      assert.deepEqual([row.sequence, row.time], [sequence, start]);
      if (row.window_source_url) assert.equal(row.end_time, end);
      assert.ok(start < end && !seen.has(sequence));
      seen.add(sequence);
      if (row.window_dataset_url) assert.equal(row.window_dataset_url, index.sources[row.district].dataset);
      if (row.window_source_url) assert.equal(row.window_source_url, index.sources[row.district].timetable);
      if (row.district === "西嶼鄉") {
        assert.equal(start, prior);
        assert.equal(Boolean(row.end_time), Boolean(row.window_dataset_url));
        assert.equal(Boolean(row.end_time), Boolean(row.window_source_url));
      } else {
        assert.equal(row.window_source_url, index.sources[row.district].timetable);
        assert.equal(row.route_complete, false);
      }
    }
  }
  const temple = records.find(r => r.route_id === "X88020001" && r.sequence === 1);
  assert.deepEqual([temple.time, temple.end_time], ["17:40", "17:45"]);
  const changedOrder = records.find(r => r.route_id === "X88020007" && r.addr.includes("五福路3巷30弄1號"));
  assert.deepEqual([changedOrder.sequence, changedOrder.time, changedOrder.end_time], [27, "19:50", "19:53"]);
  assert.ok(!records.some(r => r.route_id === "X88410004")); // Jibei has seasonal timetables.
  assert.ok(records.some(r => r.route_id === "X88410003" && r.sequence > 50)); // Reviewed second page.
});

test("all 174 previously published Penghu visit links still resolve with their original fields", () => {
  const oldRoutes = ["X88020001", "X88120001", "X88210002", "X88320002", "X88410001", "X88510001"];
  const prior = records.filter(row => oldRoutes.includes(row.route_id)).map(row => {
    const previous = row.previous_visit || row;
    const selected = {stop: row.id, line: row.route_id, addr: row.addr, seq: String(previous.sequence), at: previous.time};
    assert.ok(stopMatches(row, selected));
    assert.ok(stopMatches(row, {...selected, seq: String(row.sequence), at: row.time}));
    assert.ok(!stopMatches(row, {...selected, at: "00:00"}));
    assert.ok(!stopMatches(row, {...selected, addr: "另一站"}));
    return [row.id, previous.sequence, previous.time, row.addr].join("|");
  });
  assert.equal(prior.length, 174);
  assert.equal(createHash("sha256").update(prior.sort().join("\n")).digest("hex"),
    "ca60a3a425eace41abdacc0f4025ce52d470b0dcf69833db574dfe4cdf7f072f");
});
