import { afterEach, expect, it, vi } from "vitest";
import { deleteHistoryUrls, searchHistory, searchRuleHistoryUrls } from "./chrome";
import { rankRecordsByAiMatches } from "./ai";
import { selectedHistoryUrls } from "./historySelection";
import { historyItemToRecord, stableHistoryId } from "./historyFilters";
import { createSiteRule, normalizePatternValue } from "./siteRules";
import { cleanUrlPattern, hostAndPath, hostMatchesPattern, normalizeComparableUrl } from "./url";
import type { HistoryFilter, HistoryRecord, PatternKind, SiteRule } from "./types";

afterEach(() => vi.unstubAllGlobals());

function generator(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(state / 4294967296 * limit);
  };
}

const urls = ["https://a.test/", "http://not-a.test/", "https://x.a.test/x?q=字#top",
  "https://A.TEST.:444/p/", "file:///tmp/a", "chrome://settings/", "about:blank",
  "https://[::1]:80/a", "https://例え.test/A%20B", "https://b.test/#a.test", "broken input", undefined];
const kinds: PatternKind[] = ["domain", "urlPrefix", "urlContains", "exactUrl", "keyword"];

function accepts(row: HistoryRecord, f: HistoryFilter) {
  return (!f.text?.trim() || (row.title + " " + row.url).toLowerCase().includes(f.text.trim().toLowerCase()))
    && (!f.domain?.trim() || hostMatchesPattern(row.host, f.domain))
    && (!f.url?.trim() || cleanUrlPattern(row.url).toLowerCase().includes(cleanUrlPattern(f.url).toLowerCase()))
    && row.lastVisitTime >= (f.startTime ?? -Infinity) && row.lastVisitTime <= (f.endTime ?? Infinity);
}

function ruleOracle(row: HistoryRecord, rule: SiteRule) {
  return rule.enabled && rule.patterns.some(p => {
    const needle = normalizePatternValue(p.kind, p.value).toLowerCase();
    if (!needle) return false;
    const url = normalizeComparableUrl(row.url);
    switch (p.kind) {
      case "domain": return hostMatchesPattern(hostAndPath(row.url).host, needle);
      case "keyword": return (row.title + " " + row.url).toLowerCase().includes(needle);
      case "urlPrefix": return url.startsWith(needle);
      case "urlContains": return url.includes(needle);
      case "exactUrl": return url === needle;
    }
  });
}

it("matches the newest whole row before filtering, retains stable ties, and deletes exactly the ordered rule matches", async () => {
  for (let seed = 1; seed <= 240; seed++) {
    const pick = generator(seed);
    const items: chrome.history.HistoryItem[] = Array.from({ length: pick(80) }, () => {
      const id = pick(urls.length);
      return { id: String(id), url: urls[id], title: ["", "资料", "an A", undefined][pick(4)],
        lastVisitTime: [undefined, 0, 1, 2, 3][pick(5)], typedCount: pick(3) };
    });
    const filter: HistoryFilter = {
      text: ["", " a ", "资料", undefined][pick(4)], url: ["", "A.test", "#top", undefined][pick(4)],
      domain: ["", "a.test", "[::1]", undefined][pick(4)],
      startTime: [undefined, 0, 2][pick(3)], endTime: [undefined, 0, 3][pick(3)]
    };
    const rule = createSiteRule({ homeUrl: "https://a.test", enabled: pick(5) !== 0,
      patterns: Array.from({ length: 1 + pick(5) }, (_, i) => ({
        kind: kinds[pick(kinds.length)], id: String(i), value: ["a.test", "/x", "资料", "", "[::1]", "#top"][pick(6)]
      })) });
    vi.stubGlobal("chrome", { history: { search: async () => items } });
    const rows = items.map(historyItemToRecord).filter((r): r is HistoryRecord => r !== null);
    // Independent quadratic reference; first appearance breaks equal-time URL ties.
    const winners = [...new Set(rows.map(r => r.url))].map(url =>
      rows.filter(r => r.url === url).reduce((a, b) => a.lastVisitTime >= b.lastVisitTime ? a : b)
    ).sort((a, b) => b.lastVisitTime - a.lastVisitTime);
    expect(await searchHistory(filter), `seed ${seed}`).toEqual(winners.filter(r => accepts(r, filter)));
    expect(await searchRuleHistoryUrls({}, rule), `seed ${seed}`).toEqual(winners.filter(r => ruleOracle(r, rule)).map(r => r.url));
  }
});

it("deletes each distinct URL in first-seen order and never starts the suffix after a failure", async () => {
  for (let seed = 1; seed <= 90; seed++) {
    const pick = generator(seed);
    const input = Array.from({ length: pick(40) }, () => urls[pick(urls.length - 1)]!);
    const unique = [...new Set(input)];
    const stop = pick(unique.length + 1);
    const calls: string[] = [];
    vi.stubGlobal("chrome", { history: { deleteUrl: async ({ url }: { url: string }) => {
      calls.push(url);
      if (calls.length - 1 === stop) throw Error("interrupted");
    } } });
    if (stop < unique.length) await expect(deleteHistoryUrls(input)).rejects.toThrow("interrupted");
    else expect(await deleteHistoryUrls(input)).toBe(unique.length);
    expect(calls).toEqual(unique.slice(0, stop + 1));
  }
});

it("keeps distinct Chrome items independently selectable and rankable across searches", () => {
  const collision = ["https://fixture.test/pagjk4", "https://fixture.test/1x9xt0k"];
  expect(stableHistoryId(collision[0])).toBe(stableHistoryId(collision[1]));
  const urls = [...collision, ...Array.from({ length: 256 }, (_, i) => `https://b.test/${i}`)];
  const rows = urls.map((url, i) => historyItemToRecord({ url, id: String(i) })!);
  expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
  for (const row of rows) {
    expect(selectedHistoryUrls(rows, new Set([row.id]))).toEqual([row.url]);
    expect(rankRecordsByAiMatches(rows, [{id: row.id}])).toEqual([row]);
  }
});

it("preserves the two historical host-normalization stages even with repeated final dots", async () => {
  for (let u = 0; u <= 4; u++) {
    const url = `https://a.test${".".repeat(u)}/p`;
    const item = { id: "1", url };
    const row = historyItemToRecord(item)!;
    vi.stubGlobal("chrome", {history: {search: async () => [item]}});
    for (let d = 0; d <= 4; d++) {
      const domain = "a.test" + ".".repeat(d);
      const rule = createSiteRule({homeUrl: url, patterns: [{id: "p", kind: "domain", value: domain}]});
      expect((await searchHistory({domain})).length).toBe(Number(accepts(row, {domain})));
      expect((await searchRuleHistoryUrls({}, rule)).length).toBe(Number(ruleOracle(row, rule)));
    }
  }
});

it("exhausts all sequences of up to four items over a two-URL two-time alphabet", async () => {
  const alphabet = [0,1,2,3].map(i => ({
    id:String(i % 2), url:"https://bounded.test/"+i%2, title:"row "+i, lastVisitTime:i>>1
  }));
  for (let len = 0; len <= 4; len++) for (let code = 0; code < 4**len; code++) {
    const items=Array.from({length:len},(_,i)=>alphabet[(code>>(2*i))&3]);
    vi.stubGlobal("chrome",{history:{search:async()=>items}});
    const expected=[...new Set(items.map(r=>r.url))].map(url=>
      items.filter(r=>r.url===url).sort((a,b)=>b.lastVisitTime-a.lastVisitTime)[0]
    ).sort((a,b)=>b.lastVisitTime-a.lastVisitTime);
    expect((await searchHistory({})).map(r=>r.title)).toEqual(expected.map(r=>r.title));
  }
});
