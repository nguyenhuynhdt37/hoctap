#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const feRoot = path.resolve(__dirname, "..");
const srcRoot = path.join(feRoot, "src");

// 1. Đảm bảo next.config.ts KHÔNG ép redirect 127.0.0.1 sang localhost và cấu hình CSP/Referrer-Policy đầy đủ cho YouTube
const nextConfig = fs.readFileSync(path.join(feRoot, "next.config.ts"), "utf8");
assert.ok(
  !/destination:\s*["'`][^"'`]*localhost/.test(nextConfig),
  "next.config.ts không được ép redirect 127.0.0.1 sang localhost.",
);
assert.ok(
  nextConfig.includes('key: "Referrer-Policy", value: "strict-origin-when-cross-origin"'),
  "next.config.ts phải thiết lập header Referrer-Policy: strict-origin-when-cross-origin.",
);
assert.ok(
  nextConfig.includes("https://www.youtube-nocookie.com"),
  "next.config.ts phải cho phép https://www.youtube-nocookie.com/embed/ trong CSP frame-src.",
);

// 2. Đảm bảo root layout khai báo metadata referrer và không ép window.location.replace sang localhost
const layoutSource = fs.readFileSync(path.join(srcRoot, "app/layout.tsx"), "utf8");
assert.ok(
  layoutSource.includes('referrer: "strict-origin-when-cross-origin"'),
  "layout.tsx phải khai báo metadata referrer: strict-origin-when-cross-origin.",
);
assert.ok(
  !layoutSource.includes('"//localhost"'),
  "layout.tsx không được ép redirect 127.0.0.1 sang localhost.",
);

// 3. Đảm bảo youtube-player.tsx không redirect sang localhost, truyền origin/widget_referrer phía client và có fallback youtube-nocookie
const playerSource = fs.readFileSync(
  path.join(srcRoot, "components/user/learning_detail/video/youtube-player.tsx"),
  "utf8",
);
assert.ok(
  !playerSource.includes("window.location.replace"),
  "youtube-player.tsx không được redirect sang localhost.",
);
assert.ok(
  playerSource.includes("widget_referrer") && playerSource.includes("youtube-nocookie.com"),
  "youtube-player.tsx phải gắn widget_referrer trên client và hỗ trợ fallback youtube-nocookie.com.",
);

// 4. Quét toàn bộ thẻ <iframe> trong src/ đảm bảo 100% có referrerPolicy="strict-origin-when-cross-origin"
const missingReferrerPolicy = [];
let iframeCount = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(?:tsx|jsx)$/.test(entry.name)) {
      scanFile(full);
    }
  }
}

function scanFile(file) {
  const content = fs.readFileSync(file, "utf8");
  if (!content.includes("<iframe")) return;
  const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(sf) === "iframe"
    ) {
      iframeCount += 1;
      const hasPolicy = node.attributes.properties.some((prop) => {
        if (!ts.isJsxAttribute(prop)) return false;
        if (prop.name.getText(sf) !== "referrerPolicy") return false;
        const init = prop.initializer;
        return Boolean(
          init && ts.isStringLiteral(init) && init.text === "strict-origin-when-cross-origin",
        );
      });
      if (!hasPolicy) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        missingReferrerPolicy.push(`${path.relative(srcRoot, file)}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}

walk(srcRoot);
assert.ok(iframeCount >= 8, `Kỳ vọng quét thấy ít nhất 8 <iframe>, thực tế: ${iframeCount}`);
assert.deepEqual(
  missingReferrerPolicy,
  [],
  `Các thẻ <iframe> thiếu referrerPolicy="strict-origin-when-cross-origin": ${missingReferrerPolicy.join(", ")}`,
);

console.log(`OK: Direct 127.0.0.1 playback (no localhost redirect), YouTube player hardening, and ${iframeCount} iframes verified.`);
