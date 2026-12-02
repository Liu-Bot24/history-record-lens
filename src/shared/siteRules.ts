import type { HistoryRecord, PatternKind, SitePattern, SiteRule } from "./types";
import {
  cleanUrlPattern,
  ensureHttpUrl,
  extractHost,
  hostAndPath,
  matchesNormalizedHost,
  labelFromUrl,
  normalizeComparableUrl,
  normalizeHost
} from "./url";

export function newId(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `${prefix}_${random}`;
}

export function normalizePatternValue(kind: PatternKind, value: string): string {
  if (kind === "domain") return extractHost(value);
  if (kind === "keyword") return value.trim();
  return cleanUrlPattern(value);
}

export function createPattern(kind: PatternKind, value: string): SitePattern {
  return {
    id: newId("pattern"),
    kind,
    value: normalizePatternValue(kind, value)
  };
}

export function createSiteRule(input: Partial<SiteRule> & { homeUrl: string; name?: string }): SiteRule {
  const now = Date.now();
  const homeUrl = ensureHttpUrl(input.homeUrl);
  const host = extractHost(homeUrl);
  return {
    id: input.id ?? newId("site"),
    name: input.name?.trim() || labelFromUrl(homeUrl),
    homeUrl,
    patterns: input.patterns?.length ? input.patterns : [createPattern("domain", host)],
    enabled: input.enabled ?? true,
    quickAccess: input.quickAccess ?? true,
    cleanupEnabled: input.cleanupEnabled ?? false,
    cleanupOnTabClose: input.cleanupOnTabClose ?? false,
    confirmBeforeCleanup: input.confirmBeforeCleanup ?? false,
    createdAt: input.createdAt ?? now,
    updatedAt: now
  };
}

export function compileRuleMatcher(rule: Pick<SiteRule, "enabled" | "patterns">) {
  const patterns = rule.enabled ? rule.patterns.map(({ kind, value }) => {
    const normalized = normalizePatternValue(kind, value).toLowerCase();
    return { kind, value: kind === "domain" ? extractHost(normalized) : normalized };
  }).filter(pattern => pattern.value) : [];

  return (url: string, title = ""): boolean => {
    let host: string | undefined;
    let comparable: string | undefined;
    let text: string | undefined;
    return patterns.some(({ kind, value }) => {
      switch (kind) {
        case "domain":
          return matchesNormalizedHost(host ??= normalizeHost(hostAndPath(url).host), value);
        case "keyword":
          return (text ??= `${title} ${url}`.toLowerCase()).includes(value);
        case "urlPrefix":
          return (comparable ??= normalizeComparableUrl(url)).startsWith(value);
        case "urlContains":
          return (comparable ??= normalizeComparableUrl(url)).includes(value);
        case "exactUrl":
          return (comparable ??= normalizeComparableUrl(url)) === value;
      }
    });
  };
}

export function patternMatchesUrl(pattern: SitePattern, url: string, title = ""): boolean {
  return compileRuleMatcher({enabled: true, patterns: [pattern]})(url, title);
}

export function ruleMatchesUrl(rule: SiteRule, url: string, title = ""): boolean {
  return compileRuleMatcher(rule)(url, title);
}

export function ruleMatchesRecord(rule: SiteRule, record: HistoryRecord): boolean {
  return ruleMatchesUrl(rule, record.url, record.title);
}

export function filterRecordsByRule(records: HistoryRecord[], rule: SiteRule): HistoryRecord[] {
  const matches = compileRuleMatcher(rule);
  return records.filter(record => matches(record.url, record.title));
}

export function parseSiteListImport(input: string): SiteRule[] {
  return input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/[,\t|]/).map((part) => part.trim()).filter(Boolean);
      if (parts.length === 1) return createSiteRule({ homeUrl: parts[0], quickAccess: false, cleanupEnabled: true });

      const [name, homeUrl, ...patterns] = parts;
      return createSiteRule({
        name,
        homeUrl,
        quickAccess: false,
        cleanupEnabled: true,
        patterns: patterns.length
          ? patterns.map((pattern) => createPattern("domain", pattern))
          : [createPattern("domain", homeUrl)]
      });
    });
}
