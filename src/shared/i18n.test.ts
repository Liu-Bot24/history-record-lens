import { describe, expect, it } from "vitest";
import { createHistoryTimeFormatter, createTranslator, formatCount, formatHistoryTime } from "./i18n";

describe("i18n", () => {
  it("translates shared UI labels in English and Chinese", () => {
    expect(createTranslator("en")("app.title")).toBe("History Record Lens");
    expect(createTranslator("zh")("app.title")).toBe("历史记录透镜");
  });

  it("formats counts in the selected language", () => {
    expect(formatCount("en", "historyRecord", 2)).toBe("2 history records");
    expect(formatCount("zh", "historyRecord", 2)).toBe("2 条历史记录");
  });

  it("formats history timestamps in the selected language", () => {
    const time = new Date("2026-05-21T04:30:00.000Z").getTime();

    expect(formatHistoryTime("en", time)).toContain("May");
    expect(formatHistoryTime("zh", time)).toContain("5月");
  });
  it("formats generated times exactly like the native locale on each list render", () => {
    for (const language of ["en", "zh"] as const) {
      const format = createHistoryTimeFormatter(language);
      const reference = new Intl.DateTimeFormat(language === "en" ? "en-US" : "zh-CN", {
        month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit"
      });
      expect(format(0)).toBe(createTranslator(language)("history.unknownTime"));
      for (let day = -480; day <= 480; day += 3) {
        const time = Date.UTC(2025, 0, 1) + day * 86_401_003;
        expect(format(time)).toBe(reference.format(time));
      }
    }
  });

});
