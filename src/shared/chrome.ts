import type { HistoryFilter, HistoryRecord, SiteRule } from "./types";
import { buildDeletePreview, compileHistoryFilter, historyItemToRecord } from "./historyFilters";

import { emptyTimeRange } from "./cleanupTimeRange";
import { compileRuleMatcher } from "./siteRules";

const DEFAULT_HISTORY_LIMIT = 100_000;

function assertChromeHistory() {
  if (!globalThis.chrome?.history) {
    throw new Error("Chrome history API is not available.");
  }
}

export function buildHistorySearchQuery(filter: HistoryFilter): chrome.history.HistoryQuery {
  return {
    text: filter.text ?? "",
    startTime: filter.startTime ?? 0,
    endTime: filter.endTime,
    maxResults: filter.maxResults && filter.maxResults > 0 ? filter.maxResults : DEFAULT_HISTORY_LIMIT
  };
}

type ItemWithUrl = chrome.history.HistoryItem & { url: string };

async function matchingItems(filter: HistoryFilter, rule?: SiteRule): Promise<ItemWithUrl[]> {
  assertChromeHistory();
  if (emptyTimeRange(filter)) return [];
  const items = await chrome.history.search(buildHistorySearchQuery(filter));
  const latest = new Map<string, ItemWithUrl>();
  for (const item of items) {
    if (!item.url) continue;
    const old = latest.get(item.url);
    if (!old || (item.lastVisitTime ?? 0) > (old.lastVisitTime ?? 0)) latest.set(item.url, item as ItemWithUrl);
  }

  const matches = compileHistoryFilter(filter);
  const ruleMatches = rule && compileRuleMatcher(rule);
  const hits: ItemWithUrl[] = [];
  for (const item of latest.values()) {
    if (matches(item) && (!ruleMatches || ruleMatches(item.url, item.title))) hits.push(item);
  }
  return hits.sort((a, b) => (b.lastVisitTime ?? 0) - (a.lastVisitTime ?? 0));
}

export async function searchHistory(filter: HistoryFilter): Promise<HistoryRecord[]> {
  return (await matchingItems(filter)).map(item => historyItemToRecord(item)!);
}

export async function searchRuleHistoryUrls(filter: HistoryFilter, rule: SiteRule): Promise<string[]> {
  return (await matchingItems(filter, rule)).map(item => item.url);
}

export async function deleteHistoryUrls(urls: string[]): Promise<number> {
  assertChromeHistory();
  const uniqueUrls = Array.from(new Set(urls));
  for (const url of uniqueUrls) {
    await chrome.history.deleteUrl({ url });
  }
  return uniqueUrls.length;
}

export async function previewHistoryDelete(filter: HistoryFilter) {
  const records = await searchHistory(filter);
  return buildDeletePreview(records);
}
