import type { DeletePreview, HistoryFilter, HistoryRecord } from "./types";
import { cleanUrlPattern, extractHost, hostAndPath, matchesNormalizedHost, normalizeHost } from "./url";

export function stableHistoryId(url: string): string {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `h_${(hash >>> 0).toString(36)}`;
}

export function historyItemToRecord(item: chrome.history.HistoryItem): HistoryRecord | null {
  if (!item.url) return null;
  const { host, path } = hostAndPath(item.url);
  return {
    id: item.id ? `h_${item.id}` : stableHistoryId(item.url),
    title: item.title ?? "",
    url: item.url,
    host,
    path,
    lastVisitTime: item.lastVisitTime ?? 0,
    visitCount: item.visitCount ?? 0,
    typedCount: item.typedCount ?? 0
  };
}

type SearchableItem = Pick<chrome.history.HistoryItem, "title" | "url" | "lastVisitTime"> & { host?: string };

export function compileHistoryFilter(filter: HistoryFilter) {
  const text = filter.text?.trim().toLowerCase();
  const domain = filter.domain?.trim();
  const domainHost = domain ? extractHost(domain) : "";
  const urlNeedle = filter.url?.trim();
  const comparableNeedle = urlNeedle ? cleanUrlPattern(urlNeedle).toLowerCase() : "";

  return (item: SearchableItem): boolean => {
    const time = item.lastVisitTime ?? 0;
    if (filter.startTime !== undefined && time < filter.startTime) return false;
    if (filter.endTime !== undefined && time > filter.endTime) return false;
    const url = item.url ?? "";
    if (text && !`${item.title ?? ""} ${url}`.toLowerCase().includes(text)) return false;
    if (domain && !matchesNormalizedHost(normalizeHost(item.host ?? hostAndPath(url).host), domainHost)) return false;
    return !urlNeedle || cleanUrlPattern(url).toLowerCase().includes(comparableNeedle);
  };
}

export function recordMatchesFilter(record: HistoryRecord, filter: HistoryFilter): boolean {
  return compileHistoryFilter(filter)(record);
}

export function filterRecords(records: HistoryRecord[], filter: HistoryFilter): HistoryRecord[] {
  return records.filter(compileHistoryFilter(filter));
}

export function sortRecordsByRecent(records: HistoryRecord[]): HistoryRecord[] {
  return [...records].sort((a, b) => b.lastVisitTime - a.lastVisitTime);
}

export function buildDeletePreview(records: HistoryRecord[]): DeletePreview {
  const uniqueUrls = Array.from(new Set(records.map((record) => record.url)));
  return { records, uniqueUrls };
}

export function mergeUniqueRecords(records: HistoryRecord[]): HistoryRecord[] {
  const byUrl = new Map<string, HistoryRecord>();
  for (const record of records) {
    const previous = byUrl.get(record.url);
    if (!previous || record.lastVisitTime > previous.lastVisitTime) byUrl.set(record.url, record);
  }
  return sortRecordsByRecent(Array.from(byUrl.values()));
}
