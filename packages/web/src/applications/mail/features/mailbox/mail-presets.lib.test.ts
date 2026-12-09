import { describe, expect, it } from "vitest";
import { parseMailPresets } from "./mail-presets.lib";

const preset = {
  id: "mail-ru",
  name: "Mail.ru",
  imap: { host: "imap.mail.ru", port: 993, tls: "implicit" },
  smtp: { host: "smtp.mail.ru", port: 465, tls: "implicit" },
};

describe("parseMailPresets", () => {
  it("reads valid presets and ignores invalid entries", () => {
    expect(parseMailPresets(JSON.stringify([preset, { ...preset, smtp: { port: 0 } }]))).toEqual([
      preset,
    ]);
  });

  it("keeps custom-only mode for missing or invalid configuration", () => {
    for (const raw of ["", "not json", "{}", "[null]"]) {
      expect(parseMailPresets(raw)).toEqual([]);
    }
  });
});
