import { Check, ChevronDown, ChevronUp, Edit3, Eraser, ListPlus, ShieldCheck, Star, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { cleanupTimeRangeLabel, cleanupTimeRangeOptions } from "../shared/cleanupTimeRange";
import { getFaviconUrl, sendToBackground } from "../shared/client";
import { historyEntryWord, rangeLabelKey } from "../shared/i18n";
import type { Translator, UiLanguage } from "../shared/i18n";
import { createPattern, createSiteRule, parseSiteListImport } from "../shared/siteRules";
import { DEFAULT_SETTINGS } from "../shared/types";
import type { AppSettings, CleanupLogEntry, CleanupTimeRange, SiteRule } from "../shared/types";
import { labelFromUrl, normalizeComparableUrl } from "../shared/url";

interface HomePanelProps {
  language: UiLanguage;
  t: Translator;
  rules: SiteRule[];
  setRules: (rules: SiteRule[]) => void;
  logs: CleanupLogEntry[];
  setLogs: (logs: CleanupLogEntry[]) => void;
  settings: AppSettings;
  setSettings: (settings: AppSettings) => void;
  setStatus: (status: string) => void;
}

export function HomePanel({ language, t, rules, setRules, logs, setLogs, settings, setSettings, setStatus }: HomePanelProps) {
  const [listText, setListText] = useState("");
  const [editingList, setEditingList] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState({
    quick: true,
    list: true,
    time: false
  });
  const [listMode, setListMode] = useState<"view" | "edit">("view");

  const quickRules = useMemo(() => rules.filter((rule) => rule.enabled && rule.quickAccess), [rules]);
  const cleanupRules = useMemo(() => rules.filter((rule) => rule.enabled && rule.cleanupEnabled), [rules]);
  const cleanupTimeRange = settings.cleanupTimeRange ?? DEFAULT_SETTINGS.cleanupTimeRange;
  const autoCleanupEnabled = cleanupRules.length > 0 && cleanupRules.every((rule) => rule.cleanupOnTabClose);

  useEffect(() => {
    if (!editingList) setListText(rulesToListText(rules));
  }, [rules, editingList]);

  function showFailure(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    setStatus(message === "Invalid cleanup date range." ? t("cleanup.invalidRange") : message);
  }

  async function persist(nextRules: SiteRule[], message?: string) {
    setRules(nextRules);
    await sendToBackground({ type: "SAVE_SITE_RULES", rules: nextRules });
    if (message) setStatus(message);
  }

  async function persistSettings(nextSettings: AppSettings, message?: string) {
    setSettings(nextSettings);
    await sendToBackground({ type: "SAVE_SETTINGS", settings: nextSettings });
    if (message) setStatus(message);
  }

  async function saveTextList(text = listText) {
    const parsedRules = mergeParsedRules(parseSiteListImport(text), rules);
    await persist(parsedRules, t("cleanup.listSaved", { count: parsedRules.length }));
    setListText(rulesToListText(parsedRules));
    setEditingList(false);
  }

  async function addCurrentSite() {
    try {
      const tab = await sendToBackground({ type: "GET_ACTIVE_TAB" });
      const activeUrl = new URL(tab.url);
      const homeUrl = `${activeUrl.origin}/`;
      const rule = createSiteRule({
        name: labelFromUrl(homeUrl),
        homeUrl,
        patterns: [createPattern("domain", homeUrl)],
        quickAccess: false,
        cleanupEnabled: true,
        cleanupOnTabClose: false
      });
      const nextRules = mergeParsedRules([rule, ...rules], rules);
      await persist(nextRules, t("cleanup.currentSiteAdded"));
    } catch (error) {
      showFailure(error);
    }
  }

  async function updateRule(rule: SiteRule, message?: string) {
    await persist(rules.map((item) => (item.id === rule.id ? { ...rule, updatedAt: Date.now() } : item)), message);
  }

  async function updateCleanupTimeRange(range: CleanupTimeRange) {
    await persistSettings(
      { ...settings, cleanupTimeRange: range },
      t("cleanup.rangeStatus", { range: cleanupTimeRangeLabel(range, language) })
    );
  }

  async function toggleAutoCleanupForCleanupRules() {
    if (!cleanupRules.length) return;
    const nextValue = !autoCleanupEnabled;
    await persist(
      rules.map((rule) =>
        rule.cleanupEnabled || rule.cleanupOnTabClose
          ? { ...rule, cleanupOnTabClose: rule.cleanupEnabled ? nextValue : false, updatedAt: Date.now() }
          : rule
      ),
      nextValue ? t("cleanup.autoEnabled") : t("cleanup.autoDisabled")
    );
  }

  async function removeRule(ruleId: string) {
    await persist(rules.filter((rule) => rule.id !== ruleId), t("cleanup.removed"));
  }

  async function openRule(rule: SiteRule) {
    await sendToBackground({ type: "OPEN_URL", url: rule.homeUrl });
  }

  async function cleanRule(rule: SiteRule) {
    setBusyRuleId(rule.id);
    try {
      const result = await sendToBackground({ type: "CLEAN_SITE_RULE", ruleId: rule.id });
      setStatus(t("history.deleted", { count: result.deletedCount, entry: historyEntryWord(language, result.deletedCount) }));
      setLogs(await sendToBackground({ type: "GET_CLEANUP_LOG" }));
    } catch (error) {
      showFailure(error);
    } finally {
      setBusyRuleId(null);
    }
  }

  async function cleanAllEnabled() {
    if (!cleanupRules.length) {
      setStatus(t("cleanup.noSites"));
      return;
    }
    let deletedCount = 0;
    setBusyRuleId("all");
    try {
      for (const rule of cleanupRules) {
        const result = await sendToBackground({ type: "CLEAN_SITE_RULE", ruleId: rule.id });
        deletedCount += result.deletedCount;
      }
      setStatus(t("cleanup.cleanedAll", {
        siteCount: cleanupRules.length,
        deletedCount,
        entry: historyEntryWord(language, deletedCount)
      }));
      setLogs(await sendToBackground({ type: "GET_CLEANUP_LOG" }));
    } catch (error) {
      showFailure(error);
    } finally {
      setBusyRuleId(null);
    }
  }

  return (
    <section className={`home-panel dense ${listMode === "edit" ? "is-editing-list" : ""} ${openSections.time ? "is-time-open" : "is-time-closed"}`}>
      <section className="command-bar">
        <button className="primary" onClick={cleanAllEnabled} disabled={!cleanupRules.length || busyRuleId === "all"} type="button">
          <ShieldCheck size={16} />
          {t("cleanup.oneClick")}
        </button>
        <button onClick={addCurrentSite} type="button">
          <ListPlus size={16} />
          {t("cleanup.addCurrentSite")}
        </button>
        <label
          className={autoCleanupEnabled ? "switch-control with-tooltip is-on" : "switch-control with-tooltip"}
          data-tooltip={t("cleanup.autoTooltip")}
          aria-label={t("cleanup.autoTooltip")}
        >
          <span>{t("cleanup.auto")}</span>
          <input
            checked={autoCleanupEnabled}
            disabled={!cleanupRules.length}
            onChange={() => void toggleAutoCleanupForCleanupRules()}
            type="checkbox"
          />
          <span className="switch-track" aria-hidden="true">
            <span />
          </span>
        </label>
      </section>

      <FoldSection
        title={t("cleanup.quickAccess")}
        open={openSections.quick}
        onToggle={() => setOpenSections((value) => ({ ...value, quick: !value.quick }))}
        t={t}
      >
        {quickRules.length ? (
          <div className="quick-tile-grid">
            {quickRules.map((rule) => (
              <button className="quick-tile" key={rule.id} onClick={() => openRule(rule)} type="button" title={rule.name}>
                <SiteIcon rule={rule} />
                <span>{rule.name}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty-line">{t("cleanup.starredHint")}</div>
        )}
      </FoldSection>

      <FoldSection
        className="site-rules-section"
        title={t("cleanup.websiteList")}
        open={openSections.list}
        onToggle={() => setOpenSections((value) => ({ ...value, list: !value.list }))}
        t={t}
        action={
          <button
            className={listMode === "edit" ? "section-action with-tooltip is-on" : "section-action with-tooltip"}
            title={listMode === "edit" ? t("cleanup.doneEditing") : t("cleanup.editList")}
            data-tooltip={listMode === "edit" ? t("cleanup.saveList") : t("cleanup.editList")}
            aria-label={listMode === "edit" ? t("cleanup.doneEditing") : t("cleanup.editList")}
            onClick={async (event) => {
              event.stopPropagation();
              setOpenSections((value) => ({ ...value, list: true }));
              if (listMode === "edit") {
                await saveTextList();
                setListMode("view");
                return;
              }
              setListText(rulesToListText(rules));
              setEditingList(true);
              setListMode("edit");
            }}
            type="button"
          >
            {listMode === "edit" ? <Check size={15} /> : <Edit3 size={14} />}
          </button>
        }
      >
        {listMode === "edit" ? (
          <div className="list-editor">
            <p>{t("cleanup.formatHint")}</p>
            <textarea
              autoFocus
              value={listText}
              onFocus={() => setEditingList(true)}
              onChange={(event) => {
                setEditingList(true);
                setListText(event.target.value);
              }}
              placeholder="YouTube, https://www.youtube.com, youtube.com, youtu.be"
            />
          </div>
        ) : rules.length ? (
          <div className="history-like-list">
            {rules.map((rule) => (
              <article className="history-like-row" key={rule.id}>
                <button className="history-like-link" onClick={() => openRule(rule)} title={t("cleanup.openSite")} type="button">
                  <SiteIcon rule={rule} />
                  <span className="history-like-main">
                    <span className="row-title">{rule.name}</span>
                    <span className="row-domain">{rule.patterns.map((pattern) => pattern.value).join(", ")}</span>
                  </span>
                </button>
                <button
                  className={rule.quickAccess ? "row-toggle with-tooltip is-on" : "row-toggle with-tooltip"}
                  title={rule.quickAccess ? t("cleanup.shownQuickAccess") : t("cleanup.showQuickAccess")}
                  data-tooltip={rule.quickAccess ? t("cleanup.removeQuickAccess") : t("cleanup.addQuickAccess")}
                  aria-label={rule.quickAccess ? t("cleanup.shownQuickAccess") : t("cleanup.showQuickAccess")}
                  onClick={() => updateRule({ ...rule, quickAccess: !rule.quickAccess })}
                  type="button"
                >
                  <Star size={13} />
                </button>
                <button
                  className={rule.cleanupEnabled ? "row-toggle with-tooltip is-on" : "row-toggle with-tooltip"}
                  title={rule.cleanupEnabled ? t("cleanup.includedOneClick") : t("cleanup.includeOneClick")}
                  data-tooltip={rule.cleanupEnabled ? t("cleanup.removeFromCleanup") : t("cleanup.addToCleanup")}
                  aria-label={rule.cleanupEnabled ? t("cleanup.includedOneClick") : t("cleanup.includeOneClick")}
                  onClick={() =>
                    updateRule({
                      ...rule,
                      cleanupEnabled: !rule.cleanupEnabled,
                      cleanupOnTabClose: rule.cleanupEnabled ? false : rule.cleanupOnTabClose
                    })
                  }
                  type="button"
                >
                  <ShieldCheck size={13} />
                </button>
                <button
                  className="row-icon-button with-tooltip"
                  title={t("cleanup.cleanHistoryNow")}
                  data-tooltip={t("cleanup.cleanNow")}
                  onClick={() => cleanRule(rule)}
                  disabled={busyRuleId === rule.id}
                  type="button"
                >
                  <Eraser size={14} />
                </button>
                <button className="row-icon-button with-tooltip" title={t("common.delete")} data-tooltip={t("common.delete")} onClick={() => removeRule(rule.id)} type="button">
                  <Trash2 size={14} />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-line">{t("cleanup.emptyList")}</div>
        )}
      </FoldSection>

      <FoldSection
        className="time-range-section"
        title={t("cleanup.timeRange")}
        meta={cleanupTimeRangeLabel(cleanupTimeRange, language)}
        open={openSections.time}
        onToggle={() => setOpenSections((value) => ({ ...value, time: !value.time }))}
        t={t}
      >
        <div className="time-range-panel">
          <div className="range-options" role="group" aria-label={t("cleanup.timeRangeAria")}>
            {cleanupTimeRangeOptions.map((option) => (
              <button
                className={cleanupTimeRange.mode === option.mode ? "range-option is-active" : "range-option"}
                key={option.mode}
                onClick={() => updateCleanupTimeRange({ ...cleanupTimeRange, mode: option.mode })}
              type="button"
            >
                {t(rangeLabelKey(option.mode))}
              </button>
            ))}
          </div>
          {cleanupTimeRange.mode === "custom" ? (
            <div className="date-range-row">
              <label>
                <span>{t("common.startDate")}</span>
                <input
                  inputMode="numeric"
                  pattern="\d{4}-\d{2}-\d{2}"
                  placeholder={t("common.datePlaceholder")}
                  type="text"
                  value={cleanupTimeRange.startDate ?? ""}
                  onChange={(event) => updateCleanupTimeRange({ ...cleanupTimeRange, startDate: event.target.value })}
                />
              </label>
              <label>
                <span>{t("common.endDate")}</span>
                <input
                  inputMode="numeric"
                  pattern="\d{4}-\d{2}-\d{2}"
                  placeholder={t("common.datePlaceholder")}
                  type="text"
                  value={cleanupTimeRange.endDate ?? ""}
                  onChange={(event) => updateCleanupTimeRange({ ...cleanupTimeRange, endDate: event.target.value })}
                />
              </label>
            </div>
          ) : null}
        </div>
      </FoldSection>

    </section>
  );
}

function FoldSection({
  className,
  title,
  meta,
  open,
  onToggle,
  action,
  right,
  t,
  children
}: {
  className?: string;
  title: string;
  meta?: string;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  right?: ReactNode;
  t: Translator;
  children: ReactNode;
}) {
  return (
    <section className={className ? `fold-section ${className}` : "fold-section"}>
      <div className="fold-title">
        <span>{title}</span>
        {action}
        {right ? <div className="fold-right">{right}</div> : null}
        {meta ? <small>{meta}</small> : null}
        <button className="fold-toggle" onClick={onToggle} type="button" title={open ? t("common.collapse") : t("common.expand")}>
          {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
        </button>
      </div>
      {open ? <div className="fold-content">{children}</div> : null}
    </section>
  );
}

function SiteIcon({ rule }: { rule: SiteRule }) {
  const faviconUrl = getFaviconUrl(rule.homeUrl, 32);
  if (!faviconUrl) return <span className="favicon-fallback">{rule.name.slice(0, 1).toUpperCase()}</span>;
  return <img className="favicon" src={faviconUrl} alt="" />;
}

function rulesToListText(rules: SiteRule[]): string {
  return rules
    .map((rule) => [rule.name, rule.homeUrl, ...rule.patterns.map((pattern) => pattern.value)].filter(Boolean).join(", "))
    .join("\n");
}

function mergeParsedRules(parsedRules: SiteRule[], previousRules: SiteRule[]): SiteRule[] {
  const previousByUrl = new Map(previousRules.map((rule) => [normalizeComparableUrl(rule.homeUrl), rule]));
  const previousByName = new Map(previousRules.map((rule) => [rule.name.trim().toLowerCase(), rule]));
  const seen = new Set<string>();

  return parsedRules.flatMap((rule) => {
    const key = normalizeComparableUrl(rule.homeUrl);
    if (seen.has(key)) return [];
    seen.add(key);

    const previous = previousByUrl.get(normalizeComparableUrl(rule.homeUrl)) ?? previousByName.get(rule.name.trim().toLowerCase());
    if (!previous) return rule;

    return {
      ...rule,
      id: previous.id,
      quickAccess: previous.quickAccess,
      cleanupEnabled: previous.cleanupEnabled,
      cleanupOnTabClose: previous.cleanupOnTabClose,
      confirmBeforeCleanup: previous.confirmBeforeCleanup,
      createdAt: previous.createdAt,
      updatedAt: Date.now()
    };
  });
}
