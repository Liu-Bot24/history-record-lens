import { describe, expect, it } from "vitest";
import { createPattern, createSiteRule, mergeSiteRules, parseSiteListImport, ruleMatchesUrl } from "./siteRules";

describe("site rules", () => {
  it("matches configured domains", () => {
    const rule = createSiteRule({
      name: "YouTube",
      homeUrl: "https://youtube.com",
      patterns: [createPattern("domain", "youtube.com"), createPattern("domain", "youtu.be")]
    });

    expect(ruleMatchesUrl(rule, "https://www.youtube.com/watch?v=1")).toBe(true);
    expect(ruleMatchesUrl(rule, "https://youtu.be/abc")).toBe(true);
    expect(ruleMatchesUrl(rule, "https://notyoutube.com/watch")).toBe(false);
  });

  it("supports URL prefix and keyword patterns", () => {
    const rule = createSiteRule({
      name: "Docs",
      homeUrl: "https://developer.chrome.com",
      patterns: [createPattern("urlPrefix", "developer.chrome.com/docs"), createPattern("keyword", "extension")]
    });

    expect(ruleMatchesUrl(rule, "https://developer.chrome.com/docs/extensions/reference/api/history")).toBe(true);
    expect(ruleMatchesUrl(rule, "https://example.com/post", "Chrome extension notes")).toBe(true);
    expect(ruleMatchesUrl(rule, "https://developer.chrome.com/blog")).toBe(false);
  });

  it("imports simple site lists", () => {
    const rules = parseSiteListImport("YouTube, https://youtube.com, youtube.com, youtu.be\nhttps://www.bilibili.com");
    expect(rules).toHaveLength(2);
    expect(rules[0].name).toBe("YouTube");
    expect(rules[0].quickAccess).toBe(false);
    expect(rules[0].cleanupEnabled).toBe(true);
    expect(rules[1].name).toBe("Bilibili");
  });
});

describe("mergeSiteRules", () => {
  const saved = createSiteRule({ id: "site_docs", name: "Docs", homeUrl: "https://a.example", cleanupOnTabClose: true });

  it("gives same-name lines with different URLs distinct ids", () => {
    const merged = mergeSiteRules(parseSiteListImport("Docs, https://a.example\nDocs, https://b.example"), [saved]);
    expect(merged.map((rule) => rule.homeUrl)).toEqual(["https://a.example", "https://b.example"]);
    expect(merged[0].id).toBe("site_docs");
    expect(merged[0].cleanupOnTabClose).toBe(true);
    expect(merged[1].id).not.toBe("site_docs");
    expect(merged[1].cleanupOnTabClose).toBe(false);
  });

  it("lets the URL match win over an earlier name match", () => {
    const merged = mergeSiteRules(parseSiteListImport("Docs, https://b.example\nDocs, https://a.example"), [saved]);
    expect(merged.find((rule) => rule.homeUrl === "https://a.example")?.id).toBe("site_docs");
    expect(new Set(merged.map((rule) => rule.id)).size).toBe(2);
  });

  it("keeps the saved rule when only its URL was edited", () => {
    const merged = mergeSiteRules(parseSiteListImport("Docs, https://c.example"), [saved]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("site_docs");
    expect(merged[0].homeUrl).toBe("https://c.example");
  });

  it("does not let a newly added site take an existing site's id by name", () => {
    const added = createSiteRule({ name: "Docs", homeUrl: "https://b.example" });
    const merged = mergeSiteRules([added, saved], [saved]);
    expect(merged.map((rule) => rule.id)).toEqual([added.id, "site_docs"]);
  });

  it("drops later lines that repeat a home URL", () => {
    const merged = mergeSiteRules(parseSiteListImport("Docs, https://a.example\nOther, https://a.example/"), [saved]);
    expect(merged).toHaveLength(1);
  });

  it("splits saved rules that already share an id", () => {
    const twin = createSiteRule({ id: "site_docs", name: "Docs", homeUrl: "https://b.example", cleanupOnTabClose: true });
    const merged = mergeSiteRules(parseSiteListImport("Docs, https://a.example\nDocs, https://b.example"), [saved, twin]);
    expect(merged[0].id).toBe("site_docs");
    expect(merged[1].id).not.toBe("site_docs");
    expect(merged[1].cleanupOnTabClose).toBe(true);
  });
});
