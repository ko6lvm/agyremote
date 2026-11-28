import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseUnifiedDiff, readWorkspaceFile, resolveContained } from "../lib/workspace.js";
import { listLocalListeners } from "../lib/browser_proxy.js";

test("resolveContained and readWorkspaceFile reject traversal and symlink escapes while supporting file:// URIs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ws-test-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-outside-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-gemini-"));
  try {
    fs.writeFileSync(path.join(root, "ok.js"), "console.log('hi');\n");
    fs.writeFileSync(path.join(outsideDir, "secret.txt"), "top-secret");
    fs.symlinkSync(path.join(outsideDir, "secret.txt"), path.join(root, "escape.txt"));
    fs.writeFileSync(path.join(root, "bin.dat"), Buffer.from([0x01, 0x00, 0x02]));

    const brainArtDir = path.join(geminiRoot, "brain", "sess-abc");
    fs.mkdirSync(brainArtDir, { recursive: true });
    fs.writeFileSync(path.join(brainArtDir, "walkthrough.md"), "# Walkthrough\n");

    // Normal read succeeds
    const good = readWorkspaceFile(root, "", "ok.js", "workspace");
    assert.equal(good.kind, "code");
    assert.match(good.content, /console\.log/);

    // file:/// URL inside workspace with #Lx-Ly hash fragment succeeds
    const uriRes = readWorkspaceFile(
      root,
      "sess-abc",
      `file://${path.join(root, "ok.js")}#L1-L2`,
      "workspace",
      { geminiRoot },
    );
    assert.equal(uriRes.path, "ok.js");
    assert.equal(uriRes.source, "workspace");

    // file:/// URL pointing to session brain artifact succeeds
    const artRes = readWorkspaceFile(
      root,
      "sess-abc",
      `file://${path.join(brainArtDir, "walkthrough.md")}`,
      "workspace",
      { geminiRoot },
    );
    assert.equal(artRes.path, "artifacts/walkthrough.md");
    assert.equal(artRes.source, "artifacts");

    // file:/// pointing outside both cwd and brainDir is forbidden (403)
    assert.throws(
      () =>
        readWorkspaceFile(
          root,
          "sess-abc",
          `file://${path.join(outsideDir, "secret.txt")}`,
          "workspace",
          { geminiRoot },
        ),
      (err) => err.statusCode === 403,
    );

    // Binary detection
    const bin = readWorkspaceFile(root, "", "bin.dat", "workspace");
    assert.equal(bin.binary, true);

    // Traversal rejected (403)
    assert.throws(
      () => resolveContained(root, "../../etc/passwd"),
      (err) => err.statusCode === 403,
    );

    // Symlink escape rejected (403)
    assert.throws(
      () => resolveContained(root, "escape.txt"),
      (err) => err.statusCode === 403,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("parseUnifiedDiff extracts line numbers and counts cleanly", () => {
  const sample = [
    "diff --git a/server.js b/server.js",
    "index 111..222 100644",
    "--- a/server.js",
    "+++ b/server.js",
    "@@ -10,3 +10,4 @@ function boot()",
    " const x = 1;",
    "-const y = 2;",
    "+const y = 3;",
    "+const z = 4;",
    " return x;",
  ].join("\n");

  const files = parseUnifiedDiff(sample);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, "server.js");
  assert.equal(files[0].addCount, 2);
  assert.equal(files[0].delCount, 1);
  assert.equal(files[0].lines[0].kind, "hunk");
  assert.equal(files[0].lines[2].oldLn, 11);
  assert.equal(files[0].lines[3].newLn, 11);
});

test("listLocalListeners excludes server port", () => {
  const listeners = listLocalListeners(5003);
  assert.ok(Array.isArray(listeners));
  assert.ok(listeners.every((l) => l.port !== 5003));
});
