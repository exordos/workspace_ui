import { describe, expect, it } from "vitest";
import {
  formatAttachmentSize,
  getAttachmentExtensionLabel,
} from "~/shared/lib/attachment-card-meta.lib";
import {
  buildOutgoingMessageBody,
  buildWorkspaceComposerImageAliases,
  formatScheduledTimestamp,
  insertWorkspaceMention,
  isLikelyImageAttachment,
  normalizeImageAttachmentFile,
  prepareAttachmentFiles,
  prepareWorkspaceComposerBody,
  resolveTomorrowMorningTimestamp,
  serializeWorkspaceComposerImageAliases,
  stripWorkspaceComposerImageAliases,
  getWorkspaceComposerImageAliasLocalIds,
  removeWorkspaceComposerImageAlias,
} from "./message-composer-body.lib";
import { createWorkspaceComposerMentionParser } from "./message-composer-mentions.lib";

const BOB_UUID = "11111111-1111-4111-8111-111111111111";
const BOB_REFERENCE = `[Bob](urn:user:${BOB_UUID})`;
const parseBobMentions = createWorkspaceComposerMentionParser([
  { userUuid: BOB_UUID, displayName: "Bob", visibleText: "Bob" },
]);

describe("message-composer-body.lib", () => {
  describe("buildOutgoingMessageBody", () => {
    it("returns trimmed value without quote", () => {
      expect(buildOutgoingMessageBody("  hello  ")).toBe("hello");
    });

    it("prepends a Workspace quote reference without copying the source body", () => {
      const body = buildOutgoingMessageBody("clean reply", {
        id: "55555555-5555-4555-8555-555555555555",
        content: "quoted workspace text",
        sender_full_name: "Bob Reed",
      });

      expect(body).toBe(
        ["[Bob Reed](urn:quote:55555555-5555-4555-8555-555555555555)", "", "clean reply"].join(
          "\n",
        ),
      );
    });

    it("escapes a Workspace display name inside the mention label", () => {
      const body = buildOutgoingMessageBody("reply", {
        id: "55555555-5555-4555-8555-555555555555",
        content: "quoted",
        sender_full_name: "A]lice * Smith",
      });

      expect(body).toContain(
        "[A\\]lice \\* Smith](urn:quote:55555555-5555-4555-8555-555555555555)",
      );
    });
  });

  describe("insertWorkspaceMention", () => {
    it("replaces the active query with the person's name and keeps the cursor after it", () => {
      const result = insertWorkspaceMention("Hi @bo!", 3, 6, "Bob Reed");

      expect(result.value).toBe("Hi @Bob Reed !");
      expect(result.cursorPosition).toBe("Hi @Bob Reed ".length);
    });

    it("keeps punctuation in the person's name", () => {
      const result = insertWorkspaceMention("@a", 0, 2, "A. Lice");

      expect(result.value).toBe("@A. Lice ");
    });
  });

  describe("prepareWorkspaceComposerBody", () => {
    it("converts visible person names to canonical Workspace URNs", () => {
      expect(
        prepareWorkspaceComposerBody(
          "Hi @Боб Рид!",
          createWorkspaceComposerMentionParser([
            { userUuid: BOB_UUID, displayName: "Боб Рид", visibleText: "Боб Рид" },
          ]),
        ).serialized,
      ).toBe(`Hi [Боб Рид](urn:user:${BOB_UUID})!`);
    });

    it("does not convert a name inside an email address", () => {
      expect(prepareWorkspaceComposerBody("user@Bob.example", parseBobMentions).serialized).toBe(
        "user@Bob.example",
      );
    });

    it("keeps users with matching names unambiguous", () => {
      expect(
        prepareWorkspaceComposerBody(
          "Hi @Иван Иванов (ivan.two)!",
          createWorkspaceComposerMentionParser([
            {
              userUuid: "22222222-2222-4222-8222-222222222222",
              displayName: "Иван Иванов",
              visibleText: "Иван Иванов (ivan.one)",
            },
            {
              userUuid: BOB_UUID,
              displayName: "Иван Иванов",
              visibleText: "Иван Иванов (ivan.two)",
            },
          ]),
        ).serialized,
      ).toBe(`Hi [Иван Иванов](urn:user:${BOB_UUID})!`);
    });

    it("keeps Markdown formatting and preserves punctuation outside the mention range", () => {
      const source = "Привет, **@Bob**, @Bob.\r\n\r\n> @Bob, *@Bob*\n\n- @Bob,@Bob";
      expect(prepareWorkspaceComposerBody(source, parseBobMentions).serialized).toBe(
        `Привет, **${BOB_REFERENCE}**, ${BOB_REFERENCE}.\r\n\r\n> ${BOB_REFERENCE}, *${BOB_REFERENCE}*\n\n- ${BOB_REFERENCE},${BOB_REFERENCE}`,
      );
    });

    it("matches the full name including punctuation and skips longer unknown names", () => {
      const name = "Bob ] A. O'Neil *";
      const parseMentions = createWorkspaceComposerMentionParser([
        {
          userUuid: "22222222-2222-4222-8222-222222222222",
          displayName: "Bob",
          visibleText: "Bob",
        },
        { userUuid: BOB_UUID, displayName: name, visibleText: name },
      ]);
      expect(prepareWorkspaceComposerBody(`@${name}, @Bob.Smith`, parseMentions).serialized).toBe(
        `[Bob \\] A\\. O'Neil \\*](urn:user:${BOB_UUID}), @Bob.Smith`,
      );
    });

    it.each(["Bob (bob@example.com)", "bob@example.com", "Bob <Ops>", `Bob ${BOB_REFERENCE}`])(
      "matches the full picker label %j when it contains Markdown tokens",
      (visibleText) => {
        const parseMentions = createWorkspaceComposerMentionParser([
          { userUuid: BOB_UUID, displayName: "Bob", visibleText },
        ]);
        const source = `Hey @${visibleText}`;
        const prepared = prepareWorkspaceComposerBody(source, parseMentions);
        expect(prepared.serialized).toBe(`Hey ${BOB_REFERENCE}`);
        expect(prepared.mentions).toHaveLength(1);
        expect(prepareWorkspaceComposerBody(`\`${source}\``, parseMentions).mentions).toEqual([]);
      },
    );

    it.each([
      "https://example.com/@Bob",
      "https://intranet/@Bob",
      "www.example.com/@Bob",
      "ftp://example.com/@Bob",
      "ftp://host/path>@Bob",
      "<https://example.com/@Bob>",
      "[website](https://example.com/@Bob)",
      "[read @Bob](https://example.com)",
      "![image @Bob](https://example.com/a.png)",
      "[@Bob]: https://example.com/@Bob\n\n[reference][@Bob] [@Bob]",
      "`@Bob`",
      "```\n@Bob\n```",
      "~~~js\n@Bob\n~~~",
      "    @Bob",
      "\\@Bob",
      "\ufeff\\@Bob",
    ])("leaves protected Markdown unchanged in %j", (literal) => {
      expect(prepareWorkspaceComposerBody(`${literal}\n\n@Bob`, parseBobMentions).serialized).toBe(
        `${literal}\n\n${BOB_REFERENCE}`,
      );
    });

    it("matches text after a formatted FTP URL without changing the URL", () => {
      expect(
        prepareWorkspaceComposerBody("**ftp://host/path**@Bob**", parseBobMentions).serialized,
      ).toBe(`**ftp://host/path**${BOB_REFERENCE}**`);
    });

    it("keeps unresolved references in prose and protects code in GFM table cells", () => {
      const source = "[see @Bob]\n\n| `literal \\| @Bob` | @Bob |\n| --- | --- |";
      expect(prepareWorkspaceComposerBody(source, parseBobMentions).serialized).toBe(
        `[see ${BOB_REFERENCE}]\n\n| \`literal \\| @Bob\` | ${BOB_REFERENCE} |\n| --- | --- |`,
      );
    });

    it("reads active canonical references by UUID and leaves listed and silent links intact", () => {
      const silent = `[Bob](urn:user:${BOB_UUID} "silent")`;
      const source = `\ufeff😀 ${BOB_REFERENCE} ${silent} [user][id] [silent][quiet] \`${BOB_REFERENCE}\`\n\n[id]: urn:user:${BOB_UUID}\n[quiet]: urn:user:${BOB_UUID} "silent"`;
      expect(
        prepareWorkspaceComposerBody(source, parseBobMentions, {
          readReferences: true,
        }).mentions.map(({ start, end, kind, userUuid }) => ({
          source: source.slice(start, end),
          kind,
          userUuid,
        })),
      ).toEqual([{ source: BOB_REFERENCE, kind: "reference", userUuid: BOB_UUID }]);
      expect(prepareWorkspaceComposerBody(`${source}\n@Bob`, parseBobMentions).serialized).toBe(
        `${source}\n${BOB_REFERENCE}`,
      );
    });

    it("preserves secret delimiters and parses prose inside Workspace spoiler and quote fences", () => {
      const source = [
        "||@Bob|| :::@Bob `@Bob`:::",
        "",
        "> ````spoiler Heading @Bob",
        "> @Bob",
        ">",
        "> ```",
        "> @Bob",
        "> ```",
        "> ````",
        "",
        "- ```quote",
        "  @Bob `@Bob`",
        "  ```",
        "",
        ":::unfinished @Bob",
      ].join("\r\n");
      expect(prepareWorkspaceComposerBody(source, parseBobMentions).serialized).toBe(
        [
          `||${BOB_REFERENCE}|| :::${BOB_REFERENCE} \`@Bob\`:::`,
          "",
          "> ````spoiler Heading @Bob",
          `> ${BOB_REFERENCE}`,
          ">",
          "> ```",
          "> @Bob",
          "> ```",
          "> ````",
          "",
          "- ```quote",
          `  ${BOB_REFERENCE} \`@Bob\``,
          "  ```",
          "",
          `:::unfinished ${BOB_REFERENCE}`,
        ].join("\r\n"),
      );
    });

    it("keeps code in a secret selection while matching the following public prose", () => {
      const source = ":::```\n@Bob\n```:::\n\n@Bob";
      const prepared = prepareWorkspaceComposerBody(source, parseBobMentions);
      expect(prepared.serialized).toBe(`:::\`\`\`\n@Bob\n\`\`\`:::\n\n${BOB_REFERENCE}`);
      expect(prepared.mentions.map(({ start, end }) => source.slice(start, end))).toEqual(["@Bob"]);
    });

    it("matches a user only after an attachment display name becomes opaque Markdown", () => {
      const canonicalMarkdown = "![report @Bob copy.png](urn:image:one)";
      const aliases = buildWorkspaceComposerImageAliases([
        { localId: "one", fileName: "report @Bob copy.png", canonicalMarkdown },
      ]);
      const prepared = prepareWorkspaceComposerBody(
        "![report @Bob copy.png] @Bob",
        parseBobMentions,
        {
          imageAliases: aliases,
        },
      );
      expect(prepared.source).toBe(`${canonicalMarkdown} @Bob`);
      expect(prepared.serialized).toBe(`${canonicalMarkdown} ${BOB_REFERENCE}`);
    });
  });

  describe("Workspace composer image aliases", () => {
    const aliases = buildWorkspaceComposerImageAliases([
      { localId: "one", fileName: "shot.png", canonicalMarkdown: "![shot.png](urn:image:one)" },
      { localId: "two", fileName: "shot.png", canonicalMarkdown: "![shot.png](urn:image:two)" },
      { localId: "three", fileName: "a]\\b.png", canonicalMarkdown: "![a](urn:image:three)" },
    ]);

    it("builds readable stable tokens and numbers duplicate names", () => {
      expect(aliases.map((alias) => alias.visibleText)).toEqual([
        "![shot.png]",
        "![shot.png (2)]",
        "![a\\]\\\\b.png]",
      ]);
    });

    it("serializes aliases and identifies only present local ids", () => {
      expect(
        serializeWorkspaceComposerImageAliases(
          "A ![shot.png (2)] B ![shot.png](urn:image:one)",
          aliases,
        ),
      ).toBe("A ![shot.png](urn:image:two) B ![shot.png](urn:image:one)");
      expect(
        getWorkspaceComposerImageAliasLocalIds(
          "![shot.png (2)] ![shot.png](urn:image:one)",
          aliases,
        ),
      ).toEqual(new Set(["one", "two"]));
    });

    it("removes readable and canonical forms without corrupting canonical Markdown", () => {
      expect(
        removeWorkspaceComposerImageAlias(
          "x ![shot.png] y ![shot.png](urn:image:one)",
          aliases[0]!,
        ),
      ).toBe("x  y ");
      expect(
        removeWorkspaceComposerImageAlias(
          "x ![shot.png] y ![shot.png](urn:image:two)",
          aliases[0]!,
        ),
      ).toBe("x  y ![shot.png](urn:image:two)");
      expect(
        removeWorkspaceComposerImageAlias(
          "edited ![shot.png](urn:image:one) and ![shot.png](urn:image:two)",
          aliases[0]!,
        ),
      ).toBe("edited  and ![shot.png](urn:image:two)");
      expect(
        stripWorkspaceComposerImageAliases("A ![shot.png] B ![shot.png](urn:image:one)", aliases),
      ).toBe("A  B ![shot.png](urn:image:one)");
    });

    it("does not mark a same-named image as inline from another image canonical token", () => {
      expect(getWorkspaceComposerImageAliasLocalIds("![shot.png](urn:image:two)", aliases)).toEqual(
        new Set(["two"]),
      );
      expect(
        getWorkspaceComposerImageAliasLocalIds("![shot.png](https://example.com/x)", aliases),
      ).toEqual(new Set());
      expect(
        serializeWorkspaceComposerImageAliases("![shot.png](https://example.com/x)", aliases),
      ).toBe("![shot.png](https://example.com/x)");
    });

    it("keeps unknown text", () => {
      expect(serializeWorkspaceComposerImageAliases("unknown", aliases)).toBe("unknown");
      expect(getWorkspaceComposerImageAliasLocalIds("unknown", aliases)).toEqual(new Set());
    });

    it("serializes image aliases in outgoing body before trimming", () => {
      const prepared = prepareWorkspaceComposerBody("  hi ![shot.png]  ", parseBobMentions, {
        imageAliases: aliases,
      });
      expect(buildOutgoingMessageBody(prepared.serialized)).toBe("hi ![shot.png](urn:image:one)");
    });

    it("strips readable aliases when persisting a draft", () => {
      expect(stripWorkspaceComposerImageAliases("A ![shot.png] B", aliases)).toBe("A  B");
    });
  });

  describe("getAttachmentExtensionLabel", () => {
    it("returns FILE when no extension", () => {
      expect(getAttachmentExtensionLabel("readme")).toBe("FILE");
    });

    it("returns upper extension up to 4 chars", () => {
      expect(getAttachmentExtensionLabel("a.jpeg")).toBe("JPEG");
    });
  });

  describe("formatAttachmentSize", () => {
    it("formats bytes", () => {
      expect(formatAttachmentSize(100)).toBe("100 B");
    });

    it("formats KB", () => {
      expect(formatAttachmentSize(2048)).toBe("2 KB");
    });

    it("formats MB with one decimal place when needed", () => {
      expect(formatAttachmentSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
      expect(formatAttachmentSize(2 * 1024 * 1024)).toBe("2 MB");
    });

    it("formats GB with one decimal place when needed", () => {
      expect(formatAttachmentSize(1.25 * 1024 * 1024 * 1024)).toBe("1.3 GB");
    });
  });

  describe("resolveTomorrowMorningTimestamp", () => {
    it("returns a time after the base instant", () => {
      const base = Date.now();
      const ts = resolveTomorrowMorningTimestamp(base);
      expect(ts).toBeGreaterThan(base);
    });
  });

  describe("formatScheduledTimestamp", () => {
    it("returns a non-empty formatted string", () => {
      const s = formatScheduledTimestamp(Date.now());
      expect(typeof s).toBe("string");
      expect(s.length).toBeGreaterThan(0);
    });
  });

  describe("isLikelyImageAttachment", () => {
    it("returns true when file type is image/*", () => {
      const file = new File(["x"], "photo.png", { type: "image/png" });
      expect(isLikelyImageAttachment(file)).toBe(true);
    });

    it("returns true for empty type with image extension", () => {
      const file = new File(["x"], "image.png", { type: "" });
      expect(isLikelyImageAttachment(file)).toBe(true);
    });

    it("returns false for non-image files", () => {
      const file = new File(["x"], "readme.txt", { type: "text/plain" });
      expect(isLikelyImageAttachment(file)).toBe(false);
    });
  });

  describe("normalizeImageAttachmentFile", () => {
    it("uses fallbackMime when File.type is empty", () => {
      const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "image.png", {
        type: "",
        lastModified: 1234,
      });
      const normalized = normalizeImageAttachmentFile(file, "image/png");
      expect(normalized.type).toBe("image/png");
      expect(normalized.name).toBe("image.png");
      expect(normalized.lastModified).toBe(1234);
    });

    it("returns the same file when type is already set", () => {
      const file = new File(["x"], "photo.jpg", { type: "image/jpeg" });
      expect(normalizeImageAttachmentFile(file, "image/png")).toBe(file);
    });

    it("does not replace a non-image file type with fallbackMime", () => {
      const file = new File(["x"], "notes.txt", { type: "text/plain" });
      expect(normalizeImageAttachmentFile(file, "application/pdf")).toBe(file);
    });

    it("infers mime from extension when type and fallback are empty", () => {
      const file = new File(["x"], "screenshot.webp", { type: "" });
      const normalized = normalizeImageAttachmentFile(file);
      expect(normalized.type).toBe("image/webp");
    });

    it("infers HEIC from its name and keeps the original data", async () => {
      const file = new File(["original"], "IMG_001.HEIC", {
        type: "application/octet-stream",
        lastModified: 1234,
      });
      const normalized = normalizeImageAttachmentFile(file, "application/octet-stream");

      expect(normalized.type).toBe("image/heic");
      expect(normalized.name).toBe(file.name);
      expect(normalized.lastModified).toBe(file.lastModified);
      expect(await normalized.text()).toBe(await file.text());
    });
  });

  describe("prepareAttachmentFiles", () => {
    const now = new Date(2026, 7, 12, 14, 35, 22);

    it("preserves meaningful names from the clipboard", () => {
      const file = new File(["image"], "Снимок экрана 2026-08-12.png", {
        type: "image/png",
      });

      expect(prepareAttachmentFiles([{ file }], { source: "clipboard", now })).toEqual([file]);
    });

    it("preserves generic names chosen through the system picker", () => {
      const file = new File(["image"], "image.png", { type: "image/png" });

      expect(prepareAttachmentFiles([{ file }], { source: "picker", now })).toEqual([file]);
    });

    it("replaces generic clipboard image names and adds an index on collision", () => {
      const first = new File(["first"], "image.png", { type: "image/png", lastModified: 10 });
      const second = new File(["second"], "blob.png", {
        type: "image/png",
        lastModified: 20,
      });
      const existing = new File(["existing"], "pasted-image-20260812-143522.png", {
        type: "image/png",
      });

      const prepared = prepareAttachmentFiles([{ file: first }, { file: second }], {
        source: "clipboard",
        existingFiles: [existing],
        now,
      });

      expect(prepared.map((file) => file.name)).toEqual([
        "pasted-image-20260812-143522-2.png",
        "pasted-image-20260812-143522-3.png",
      ]);
      expect(prepared.map((file) => file.lastModified)).toEqual([10, 20]);
    });

    it("generates a typed name for unnamed non-image clipboard files", () => {
      const file = new File(["document"], "", { type: "application/pdf" });

      const [prepared] = prepareAttachmentFiles([{ file }], { source: "clipboard", now });

      expect(prepared?.name).toBe("pasted-file-20260812-143522.pdf");
      expect(prepared?.type).toBe("application/pdf");
    });

    it("uses fallbackMime for an unnamed non-image clipboard file with an empty type", () => {
      const file = new File(["document"], "", { type: "", lastModified: 1234 });

      const [prepared] = prepareAttachmentFiles([{ file, fallbackMime: "application/pdf" }], {
        source: "clipboard",
        now,
      });

      expect(prepared?.name).toBe("pasted-file-20260812-143522.pdf");
      expect(prepared?.type).toBe("application/pdf");
      expect(prepared?.lastModified).toBe(1234);
    });

    it("uses the normalized MIME extension for generic clipboard images", () => {
      const file = new File(["<svg />"], "image.svg+xml", { type: "image/svg+xml" });

      const [prepared] = prepareAttachmentFiles([{ file }], { source: "clipboard", now });

      expect(prepared?.name).toBe("pasted-image-20260812-143522.svg");
    });
  });
});
