import { expect, it } from "vitest";
import { buildAiRecordPayload, parseAiMatches, rankRecordsByAiMatches, runBatchedAiMatchResult } from "./ai";
import { selectAllHistory, selectedHistoryUrls, pruneHistorySelection, toggleHistorySelection } from "./historySelection";
import { detectBrowserLanguage, loadLanguagePreference, saveLanguagePreference } from "./localPreferences";
import type { HistoryRecord } from "./types";

function rows(n: number): HistoryRecord[] {
  return Array.from({length:n}, (_, i) => ({id:String(i), title:"Record " + i,
    url:`https://fixture.test/${i}?private=${i}#hash`, host:"fixture.test", path:"/"+i,
    lastVisitTime:i, typedCount:i%3, visitCount:i+1}));
}

it("keeps valid model matches next to nulls and rejects zero confidence in every supported envelope", () => {
  for (let i=0; i<48; i++) {
    const id=String(i);
    const input=[null, false, 3, {}, {id:"",confidence:1}, {id}, {id,confidence:0}];
    for (const data of [input,{matches:input},{results:input}]) {
      expect(parseAiMatches(JSON.stringify(data))).toEqual([{id,confidence:undefined}]);
    }
  }
});

it("partitions candidates exactly once, limits concurrency, keeps the largest score and reports partial failures", async () => {
  for (const n of [0,1,6,7,8,61,130]) for (const batchSize of [1,7,32]) for (const limit of [1,3,8]) {
    const records=rows(n), seen:string[]=[];
    let active=0, peak=0;
    const {matches,debug}=await runBatchedAiMatchResult(records, async (batch,i) => {
      expect(batch.length).toBeLessThanOrEqual(batchSize);
      seen.push(...batch.map(row=>row.id));
      peak=Math.max(peak,++active);
      await Promise.resolve();
      --active;
      if(i%5===4) throw Error("fixture batch");
      return [{id:"0",confidence:(i+1)/1000}, {id:"unknown",confidence:1}];
    },{batchSize,maxConcurrency:limit,continueOnBatchError:true});
    const total=Math.ceil(n/batchSize);
    expect(seen).toEqual(records.map(r=>r.id));
    expect(peak).toBe(Math.min(total,limit));
    expect(debug.batchErrors.length).toBe(Math.floor(total/5));
    expect(debug.batchReturnedCounts.reduce((a,b)=>a+b,0)).toBe(debug.returnedMatchCount);
    expect(rankRecordsByAiMatches(records,matches)).toEqual(records.slice(0,1));
    if(n) expect(matches.find(m=>m.id==="0")?.confidence).toBe((total%5===0?total-1:total)/1000);
  }
});

it("retains visible order, intersects selections and omits URL queries and fragments when configured", () => {
  for (let n=0; n<84; n++) {
    const records=rows(n), visible=records.filter((_,i)=>i%3!==0).reverse();
    const selection=selectAllHistory(records);
    const pruned=pruneHistorySelection(visible,selection);
    expect(selectedHistoryUrls(visible,pruned)).toEqual(visible.map(r=>r.url));
    expect(toggleHistorySelection(toggleHistorySelection(pruned,"42"),"42")).toEqual(pruned);
    for(const [i,payload] of buildAiRecordPayload(records,{includeQueryStrings:false}).entries()) {
      expect(payload.url).toBe("fixture.test/"+i);
      expect(Object.keys(payload).sort()).toEqual(["id","lastVisitTime","title","typedCount","url","visitCount"]);
    }
  }
});

it("preserves explicit bilingual preferences across browser language orderings and storage failures", () => {
  const languages=["fr","en-US","zh-Hans","de","zh-TW","en"];
  for(const first of languages) for(const second of languages) for(const lang of ["en","zh"] as const) {
    const order=[first,second];
    const detected=order.find(tag=>tag.startsWith("en")||tag.startsWith("zh"))?.startsWith("zh")?"zh":"en";
    expect(detectBrowserLanguage(order)).toBe(detected);
    let saved:string|null=null;
    const storage={getItem:()=>saved,setItem:(_:string,v:string)=>{saved=v;}};
    saveLanguagePreference(lang,storage);
    expect(loadLanguagePreference(storage,order)).toBe(lang);
    expect(loadLanguagePreference({getItem(){throw Error();}, setItem(){}},order)).toBe(detected);
  }
});
