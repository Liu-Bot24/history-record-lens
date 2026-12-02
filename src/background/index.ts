import { buildAiChatRequest, parseAiMatches, rankRecordsByAiMatches, runBatchedAiMatchResult } from "../shared/ai";
import { deleteHistoryUrls, searchHistory, searchRuleHistoryUrls } from "../shared/chrome";
import { cleanupTimeRangeToFilter, emptyTimeRange } from "../shared/cleanupTimeRange";
import { newId, ruleMatchesUrl } from "../shared/siteRules";
import {
  appendCleanupLog,
  getCleanupLog,
  getSettings,
  getSiteRules,
  saveSettings,
  saveSiteRules
} from "../shared/storage";
import type { BackgroundRequest, BackgroundResponse } from "../shared/messages";
import type { AiProvider, CleanupLogEntry, HistoryRecord, RuntimeTabSnapshot, SiteRule } from "../shared/types";

const tabIndex = new Map<number, RuntimeTabSnapshot>();
const TAB_SNAPSHOT_PREFIX = "runtimeTabSnapshot:";
const PENDING_AUTO_CLEANUP_RULE_IDS_KEY = "pendingAutoCleanupRuleIds";

function tabSnapshotKey(tabId: number): string {
  return `${TAB_SNAPSHOT_PREFIX}${tabId}`;
}

function tabSnapshotStorage(): chrome.storage.StorageArea {
  return chrome.storage.session ?? chrome.storage.local;
}

async function getStoredTabSnapshot(tabId: number): Promise<RuntimeTabSnapshot | undefined> {
  const key = tabSnapshotKey(tabId);
  const result = await tabSnapshotStorage().get(key);
  return result[key] as RuntimeTabSnapshot | undefined;
}

async function saveStoredTabSnapshot(snapshot: RuntimeTabSnapshot): Promise<void> {
  await tabSnapshotStorage().set({ [tabSnapshotKey(snapshot.tabId)]: snapshot });
}

async function removeStoredTabSnapshot(tabId: number): Promise<void> {
  await tabSnapshotStorage().remove(tabSnapshotKey(tabId));
}

async function clearStoredTabSnapshots(): Promise<void> {
  const values = await tabSnapshotStorage().get(null);
  const keys = Object.keys(values).filter((key) => key.startsWith(TAB_SNAPSHOT_PREFIX));
  if (keys.length) await tabSnapshotStorage().remove(keys);
}

async function getPendingAutoCleanupRuleIds(): Promise<string[]> {
  const result = await chrome.storage.local.get(PENDING_AUTO_CLEANUP_RULE_IDS_KEY);
  const raw = result[PENDING_AUTO_CLEANUP_RULE_IDS_KEY];
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
}

async function setPendingAutoCleanupRuleIds(ruleIds: string[]): Promise<void> {
  await chrome.storage.local.set({ [PENDING_AUTO_CLEANUP_RULE_IDS_KEY]: Array.from(new Set(ruleIds)) });
}

async function addPendingAutoCleanupRuleIds(ruleIds: string[]): Promise<void> {
  if (!ruleIds.length) return;
  await setPendingAutoCleanupRuleIds([...(await getPendingAutoCleanupRuleIds()), ...ruleIds]);
}

async function removePendingAutoCleanupRuleIds(ruleIds: string[]): Promise<void> {
  if (!ruleIds.length) return;
  const removed = new Set(ruleIds);
  await setPendingAutoCleanupRuleIds((await getPendingAutoCleanupRuleIds()).filter((ruleId) => !removed.has(ruleId)));
}

async function prunePendingAutoCleanupRuleIds(rules: SiteRule[]): Promise<void> {
  const autoRuleIds = new Set(
    rules.filter((rule) => rule.enabled && rule.cleanupEnabled && rule.cleanupOnTabClose).map((rule) => rule.id)
  );
  await setPendingAutoCleanupRuleIds((await getPendingAutoCleanupRuleIds()).filter((ruleId) => autoRuleIds.has(ruleId)));
}

async function getDefaultProvider(providerId?: string): Promise<AiProvider> {
  const settings = await getSettings();
  const provider =
    settings.aiProviders.find((item) => item.id === providerId) ??
    settings.aiProviders.find((item) => item.id === settings.defaultProviderId) ??
    settings.aiProviders.find((item) => item.isDefault) ??
    settings.aiProviders[0];

  if (!provider) throw new Error("No model service is configured.");
  if (!provider.apiKey.trim()) throw new Error("The current model service is missing an API Key.");
  if (!provider.baseUrl.trim()) throw new Error("The current model service is missing an API Base URL.");
  if (!provider.model.trim()) throw new Error("The current model service is missing a model name.");
  return provider;
}

async function callProvider(provider: AiProvider, query: string, records: HistoryRecord[] = []) {
  const settings = await getSettings();
  const request = buildAiChatRequest(provider, query, records, {
    includeQueryStrings: settings.includeQueryStringsInAi,
    temperature: settings.aiTemperature
  });

  const response = await fetch(request.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${provider.apiKey}`
    },
    body: JSON.stringify(request.body)
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`AI request failed (${response.status}): ${text.slice(0, 240)}`);
  }

  const json = await response.json();
  const content = json?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("The model service returned an unrecognized response.");
  return parseAiMatches(content);
}

async function getMatchingRules(url: string, rules?: SiteRule[]) {
  const siteRules = rules ?? (await getSiteRules());
  return siteRules.filter((rule) => rule.cleanupEnabled && ruleMatchesUrl(rule, url));
}

async function getMatchingRuleIds(url: string, rules?: SiteRule[]) {
  return (await getMatchingRules(url, rules)).map((rule) => rule.id);
}

async function rememberTab(tab: chrome.tabs.Tab) {
  if (!tab.id) return;
  if (!tab.url || !/^https?:\/\//i.test(tab.url)) {
    tabIndex.delete(tab.id);
    await removeStoredTabSnapshot(tab.id);
    return;
  }
  const matchedRules = await getMatchingRules(tab.url);
  const matchedRuleIds = matchedRules.map((rule) => rule.id);
  if (!matchedRuleIds.length) {
    tabIndex.delete(tab.id);
    await removeStoredTabSnapshot(tab.id);
    return;
  }
  const snapshot = {
    tabId: tab.id,
    windowId: tab.windowId,
    url: tab.url,
    matchedRuleIds,
    updatedAt: Date.now()
  };
  tabIndex.set(tab.id, snapshot);
  await saveStoredTabSnapshot(snapshot);
  await addPendingAutoCleanupRuleIds(matchedRules.filter((rule) => rule.cleanupOnTabClose).map((rule) => rule.id));
}

async function rebuildTabIndex() {
  tabIndex.clear();
  await clearStoredTabSnapshots();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => rememberTab(tab)));
}

async function hasOpenMatchingTab(rule: SiteRule): Promise<boolean> {
  const tabs = await chrome.tabs.query({});
  return tabs.some((tab) => Boolean(tab.url && ruleMatchesUrl(rule, tab.url)));
}

async function cleanupRule(rule: SiteRule, trigger: CleanupLogEntry["trigger"]) {
  const settings = await getSettings();
  const filter = cleanupTimeRangeToFilter(settings.cleanupTimeRange);
  if (emptyTimeRange(filter)) throw new Error("Invalid cleanup date range.");
  const urls = await searchRuleHistoryUrls(filter, rule);
  const deletedCount = await deleteHistoryUrls(urls);
  await appendCleanupLog({
    id: newId("cleanup"),
    ruleId: rule.id,
    ruleName: rule.name,
    deletedCount,
    createdAt: Date.now(),
    trigger
  });
  return { deletedCount };
}

async function cleanupAfterTabClose(ruleIds: string[]) {
  if (!ruleIds.length) return;
  const rules = await getSiteRules();
  const processedRuleIds = new Set<string>();
  for (const rule of rules.filter((item) => ruleIds.includes(item.id) && item.cleanupEnabled && item.enabled)) {
    if (!rule.cleanupOnTabClose) {
      processedRuleIds.add(rule.id);
      continue;
    }
    const stillOpen = await hasOpenMatchingTab(rule);
    if (!stillOpen) {
      await cleanupRule(rule, "tabClose");
      processedRuleIds.add(rule.id);
    }
  }
  await removePendingAutoCleanupRuleIds(Array.from(processedRuleIds));
}

async function cleanupPendingAutoCleanupRules() {
  const pendingRuleIds = await getPendingAutoCleanupRuleIds();
  if (!pendingRuleIds.length) return;

  const rules = await getSiteRules();
  const activeAutoRuleIds = new Set(
    rules.filter((rule) => rule.enabled && rule.cleanupEnabled && rule.cleanupOnTabClose).map((rule) => rule.id)
  );
  const inactiveRuleIds = pendingRuleIds.filter((ruleId) => !activeAutoRuleIds.has(ruleId));
  await removePendingAutoCleanupRuleIds(inactiveRuleIds);
  await cleanupAfterTabClose(pendingRuleIds.filter((ruleId) => activeAutoRuleIds.has(ruleId)));
}

async function handleTabRemoved(tabId: number) {
  const snapshot = tabIndex.get(tabId) ?? (await getStoredTabSnapshot(tabId));
  tabIndex.delete(tabId);
  await removeStoredTabSnapshot(tabId);
  if (snapshot) {
    await cleanupAfterTabClose(snapshot.matchedRuleIds);
    return;
  }
  await cleanupPendingAutoCleanupRules();
}

async function handleMessage(message: BackgroundRequest): Promise<unknown> {
  switch (message.type) {
    case "GET_SETTINGS":
      return getSettings();
    case "SAVE_SETTINGS":
      await saveSettings(message.settings);
      return message.settings;
    case "TEST_AI_PROVIDER": {
      const provider = await getDefaultProvider(message.providerId);
      await callProvider(provider, "Return no matches for this connection test.", []);
      return { ok: true };
    }
    case "GET_SITE_RULES":
      return getSiteRules();
    case "SAVE_SITE_RULES":
      await saveSiteRules(message.rules);
      await prunePendingAutoCleanupRuleIds(message.rules);
      await rebuildTabIndex();
      return message.rules;
    case "GET_ACTIVE_TAB": {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url || !/^https?:\/\//i.test(tab.url)) throw new Error("The current tab is not a site that can be added.");
      return { title: tab.title ?? "", url: tab.url };
    }
    case "GET_CLEANUP_LOG":
      return getCleanupLog();
    case "SEARCH_HISTORY":
      return searchHistory(message.filter);
    case "DELETE_URLS":
      return { deletedCount: await deleteHistoryUrls(message.urls) };
    case "DELETE_FILTERED": {
      const records = await searchHistory(message.filter);
      return { deletedCount: await deleteHistoryUrls(records.map((record) => record.url)) };
    }
    case "OPEN_URL":
      await chrome.tabs.create({ url: message.url });
      return { opened: true };
    case "CLEAN_SITE_RULE": {
      const rules = await getSiteRules();
      const rule = rules.find((item) => item.id === message.ruleId);
      if (!rule) throw new Error("Could not find this site rule.");
      return cleanupRule(rule, "manual");
    }
    case "AI_QUERY": {
      const provider = await getDefaultProvider(message.providerId);
      const records = await searchHistory(message.filter);
      const result = await runBatchedAiMatchResult(records, (batch) => callProvider(provider, message.query, batch), {
        continueOnBatchError: true
      });
      const rankedRecords = rankRecordsByAiMatches(records, result.matches);
      return {
        matches: result.matches,
        records: rankedRecords,
        debug: { ...result.debug, validRecordCount: rankedRecords.length }
      };
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
  rebuildTabIndex().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  rebuildTabIndex()
    .then(() => cleanupPendingAutoCleanupRules())
    .catch(console.error);
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url || tab.url) rememberTab(tab).catch(console.error);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  handleTabRemoved(tabId).catch(console.error);
});

chrome.runtime.onMessage.addListener((message: BackgroundRequest, _sender, sendResponse) => {
  handleMessage(message)
    .then((data) => sendResponse({ ok: true, data } satisfies BackgroundResponse))
    .catch((error: unknown) => {
      const messageText = error instanceof Error ? error.message : String(error);
      sendResponse({ ok: false, error: messageText } satisfies BackgroundResponse);
    });
  return true;
});
