#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const feRoot = path.resolve(__dirname, "..");
const srcRoot = path.join(feRoot, "src");

// 1. Kiểm tra next.config.ts dùng đúng hostname không kèm port cho `type: "host"`
const nextConfig = fs.readFileSync(path.join(feRoot, "next.config.ts"), "utf8");
assert.ok(
  !/type:\s*["']host["']\s*,\s*value:\s*["']127\.0\.0\.1:\d+["']/.test(nextConfig),
  "next.config.ts không được gắn số cổng vào `type: \"host\"` (Next.js strip port trước khi khớp).",
);
assert.ok(
  /type:\s*["']host["']\s*,\s*value:\s*["']127\.0\.0\.1["']/.test(nextConfig),
  "next.config.ts phải redirect host `127.0.0.1` sang `localhost`.",
);
assert.ok(
  /type:\s*["']host["']\s*,\s*value:\s*["']\[::1\]["']/.test(nextConfig),
  "next.config.ts phải redirect host `[::1]` sang `localhost`.",
);
assert.ok(
  /key:\s*["']accept["']\s*,\s*value:\s*["']\.\*text\/html\.\*["']/.test(nextConfig),
  "next.config.ts phải giới hạn redirect theo Accept text/html để không làm gãy Docker healthcheck wget.",
);

// 2. Kiểm tra pre-hydration guard ở root layout
const layoutSource = fs.readFileSync(path.join(srcRoot, "app/layout.tsx"), "utf8");
assert.ok(
  layoutSource.includes('host === "127.0.0.1"') && layoutSource.includes("window.location.replace("),
  "layout.tsx phải có client guard chuyển 127.0.0.1 về localhost trước khi hydrate.",
);

// 3. Kiểm tra youtube-player.tsx không gắn trực tiếp origin là IP trần
const playerSource = fs.readFileSync(
  path.join(srcRoot, "components/user/learning_detail/video/youtube-player.tsx"),
  "utf8",
);
assert.ok(
  playerSource.includes("isLoopbackIpHostname") && playerSource.includes("isRawIpHostname"),
  "youtube-player.tsx phải loại bỏ raw IP origin và bảo vệ loopback host.",
);

// 4. Quét toàn bộ thẻ <iframe> trong src/ đảm bảo đều có referrerPolicy="strict-origin-when-cross-origin"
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

console.log(`OK: YouTube 127.0.0.1 redirect, player origin guard, and ${iframeCount} iframes verified.`);
