import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getStorePackageBaseName, getStorePackageFilePath, getStorePackageFileName } from "./store-release.mjs";

describe("store release naming", () => {
  it("builds the expected Chrome Web Store package names", () => {
    expect(getStorePackageBaseName("1.0.3")).toBe("history-record-lens-v1.0.3-cws");
    expect(getStorePackageFileName("1.0.3")).toBe("history-record-lens-v1.0.3-cws.zip");
    expect(getStorePackageFilePath("1.0.3")).toBe("releases/history-record-lens-v1.0.3-cws.zip");
  });
  it("preserves all localized manifest references, release versions and declared icon dimensions", () => {
    const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
    const manifest = json("public/manifest.json");
    expect(manifest.minimum_chrome_version).toBe("116");
    expect(manifest.version).toBe(json("package.json").version);
    expect(manifest.version).toBe(json("package-lock.json").version);
    const keys = [...JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)].map(m => m[1]);
    for (const locale of ["en", "zh_CN"]) {
      const catalog = json(`public/_locales/${locale}/messages.json`);
      for (const key of keys) expect(catalog[key]?.message.trim()).toBeTruthy();
    }
    for (const icons of [manifest.icons, manifest.action.default_icon]) {
      for (const [size, path] of Object.entries(icons)) {
        const png = readFileSync("public/" + path);
        expect(png.subarray(1,4).toString()).toBe("PNG");
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(size), Number(size)]);
      }
    }
  });

  it("names each generated release consistently for every tested version", () => {
    for (let major=0; major<4; major++) for (let minor=0; minor<9; minor++) for (let patch=0; patch<11; patch++) {
      const version = [major,minor,patch].join(".");
      expect(getStorePackageFileName(version)).toBe(`history-record-lens-v${version}-cws.zip`);
      expect(getStorePackageFilePath(version)).toBe("releases/" + getStorePackageFileName(version));
    }
  });

});
