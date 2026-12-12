import { existsSync, globSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function documents(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    // Archived proposals retain their original, potentially obsolete references.
    if (entry.isDirectory()) return entry.name === "archive" ? [] : documents(path);
    return entry.isFile() && [".md", ".mdc"].includes(extname(path)) ? [path] : [];
  });
}

const requested = process.argv.slice(2);
const files = requested.length
  ? requested.map((path) => resolve(root, path))
  : [
      ...readdirSync(root)
        .filter((name) => name.endsWith(".md") || name === ".cursorrules")
        .map((name) => join(root, name)),
      ...["docs", ".cursor", ".agents", ".github"].flatMap((name) => documents(join(root, name))),
    ];

const failures = [];
let checkedLinks = 0;
let checkedImports = 0;
let checkedGlobs = 0;
let checkedPaths = 0;
let checkedAnchors = 0;
const sourceExtensions = ["", ".ts", ".tsx", ".js", ".jsx", ".json", ".css"];

function fail(file, text, offset, message) {
  const line = text.slice(0, offset).split("\n").length;
  failures.push(`${relative(root, file)}:${line}: ${message}`);
}

function withoutFences(text) {
  // Keep offsets stable while excluding fenced examples from Markdown link parsing.
  let fence = null;
  return text
    .split("\n")
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      const wasFenced = fence != null;
      if (marker && fence == null) fence = marker;
      else if (marker && marker[0] === fence?.[0] && marker.length >= fence.length) fence = null;
      return wasFenced || fence != null ? " ".repeat(line.length) : line;
    })
    .join("\n");
}

function markdownAnchors(prose) {
  const anchors = new Set();
  for (const [, heading] of prose.matchAll(/^ {0,3}#{1,6}[ \t]+(.+)$/gm)) {
    const base = heading
      .replace(/[ \t]+#+[ \t]*$/, "")
      .trim()
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .replace(/(?<![\p{L}\p{N}_])(_{1,2})(.+?)\1(?![\p{L}\p{N}_])/gu, "$2")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "")
      .replaceAll(" ", "-");
    let slug = base;
    for (let i = 1; anchors.has(slug); i++) slug = `${base}-${i}`;
    anchors.add(slug);
  }
  return anchors;
}

function checkAgentPaths(file, prose) {
  const source = resolve(root, "packages/web/src");
  for (const match of prose.matchAll(/`([^`\n]+)`/g)) {
    const target = match[1];
    if (!/^[\w./~-]+$/.test(target) || target.includes("...") || target.includes("path/to/"))
      continue;
    // Bare source filenames often refer to a sibling of the preceding example.
    const web =
      /^(?:app|applications|entities|features|i18n|modules|pages|platform|shared|test|widgets)\//.test(
        target,
      );
    const alias = target.startsWith("~/");
    const local =
      /^(?:packages|docs|scripts|e2e|references|\.agents|\.cursor|\.github|\.{1,2})\//.test(target);
    const standalone =
      /^(?:[\w.-]+\.mdc?|\.nvmrc|\.gitlab-ci\.yml|package\.json|lerna\.json|[\w-]+\.config\.[jt]s)$/.test(
        target,
      );
    if (!web && !alias && !local && !standalone) continue;
    checkedPaths++;
    const paths = alias
      ? sourceExtensions.map((suffix) => resolve(source, target.slice(2)) + suffix)
      : web
        ? [resolve(source, target)]
        : [join(root, target), join(dirname(file), target)];
    if (!paths.some(existsSync)) fail(file, prose, match.index, `Path not found: ${target}`);
  }
}

// Cursor rules use a YAML block list of repository-relative patterns.
function checkRuleGlobs(file, text) {
  const header = /^---\r?\n[\s\S]*?^---[ \t]*\r?$/m.exec(text);
  if (!header || header.index !== 0) return;
  let inGlobs = false;
  for (const match of header[0].matchAll(/^(.+)$/gm)) {
    const line = match[1];
    if (/^\s*#/.test(line)) continue;
    if (/^\S/.test(line)) inGlobs = /^globs:\s*$/.test(line);
    if (!inGlobs || !/^\s+-\s/.test(line)) continue;
    const pattern = line
      .replace(/^\s+-\s+/, "")
      .replace(/\s+#.*$/, "")
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
    checkedGlobs++;
    if (!pattern || isAbsolute(pattern) || pattern.split("/").includes("..")) {
      fail(file, text, match.index, "Invalid rule glob: " + JSON.stringify(pattern));
      continue;
    }
    const matches = globSync(pattern, {
      cwd: root,
      withFileTypes: true,
      exclude: (entry) => entry.name === "node_modules" || entry.name === ".git",
    });
    if (!matches.some((entry) => entry.isFile())) {
      fail(file, text, match.index, "No matching files: " + pattern);
    }
  }
}

const headings = new Map();

for (const file of files) {
  if (!existsSync(file) || !statSync(file).isFile()) {
    failures.push(`Not a file: ${relative(root, file)}`);
    continue;
  }
  const text = readFileSync(file, "utf8");
  const prose = withoutFences(text);
  const name = relative(root, file).replaceAll("\\", "/");
  if (
    name === "AGENTS.md" ||
    name === ".cursorrules" ||
    name.startsWith(".agents/") ||
    name.startsWith(".cursor/")
  )
    checkAgentPaths(file, prose);
  if (name.startsWith(".cursor/rules/") && name.endsWith(".mdc")) checkRuleGlobs(file, text);

  const inline = /\[[^\]\n]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\s*\)/g;
  const references = /^\s*\[[^\]\n]+\]:\s*(?:<([^>]+)>|(\S+))/gm;
  for (const match of [...prose.matchAll(inline), ...prose.matchAll(references)]) {
    const target = match[1] ?? match[2];
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
    const [url, fragment] = target.split("#", 2);
    const path = url.split("?", 1)[0];
    if (!path && !fragment) continue;
    checkedLinks++;
    let decoded, anchor;
    try {
      decoded = decodeURIComponent(path);
      anchor = decodeURIComponent(fragment ?? "");
    } catch {
      fail(file, text, match.index, "Invalid URL encoding: " + target);
      continue;
    }
    const resolved = !decoded
      ? file
      : isAbsolute(decoded)
        ? resolve(root, "." + decoded)
        : resolve(dirname(file), decoded);
    if (!existsSync(resolved)) {
      fail(file, text, match.index, "Missing local link: " + target);
    } else if (anchor && /\.mdc?$/i.test(resolved) && statSync(resolved).isFile()) {
      checkedAnchors++;
      if (!headings.has(resolved)) {
        const content = resolved === file ? prose : withoutFences(readFileSync(resolved, "utf8"));
        headings.set(resolved, markdownAnchors(content));
      }
      if (!headings.get(resolved).has(anchor))
        fail(file, text, match.index, "Heading not found: " + target);
    }
  }

  // ADR examples describe historical decisions, not current copy-paste imports.
  if (name.startsWith("docs/adr/")) continue;
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)["'](~\/[^"']+)["']/g)) {
    const target = match[1];
    if (/[<>*{}]/.test(target)) continue;
    checkedImports++;
    const base = resolve(root, "packages/web/src", target.slice(2));
    const found = sourceExtensions.some((suffix) => {
      const path = base + suffix;
      return existsSync(path) && statSync(path).isFile();
    });
    if (!found)
      fail(file, text, match.index, `Import must resolve to a concrete source file: ${target}`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Documentation OK: ${files.length} files, ${checkedLinks} local links, ${checkedAnchors} headings, ${checkedGlobs} rule globs, ${checkedPaths} agent paths, ${checkedImports} import paths.`,
  );
}
