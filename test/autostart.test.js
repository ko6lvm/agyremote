import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LINUX_SYSTEMD_UNIT,
  MACOS_LAUNCHD_LABEL,
  WINDOWS_RUN_KEY,
  WINDOWS_TASK_NAME,
  buildLaunchdPlistXml,
  buildLinuxSystemdUnit,
  buildWindowsTaskXml,
  installSpokeAutostart,
  resolveAutostartSpec,
  uninstallSpokeAutostart,
  xmlEscape,
} from "../lib/autostart.js";

test("autostart builders generate valid macOS LaunchAgent plist, Windows UTF-16LE Task XML, and Linux systemd unit without secrets", () => {
  assert.equal(xmlEscape(`a&b<c>"'`), "a&amp;b&lt;c&gt;&quot;&apos;");

  // macOS plist escapes XML, merges Homebrew/local PATHs, and preserves allowlisted flags only
  const macSpec = resolveAutostartSpec({
    argv: ["--install-autostart", "--no-terminal", "--lock-machine-config", "--config-dir", "/Users/dev/cfg & <1>"],
    platform: "darwin",
    homeDir: "/Users/dev",
    execPath: "/opt/homebrew/Cellar/node/22/bin/node",
    scriptPath: "/Users/dev/agyremote/server.js",
    env: { SHELL: "/bin/zsh", PATH: "/usr/bin:/bin", AGYREMOTE_PAIR_CODE: "SECRET_SHOULD_NOT_LEAK" },
  });
  const plist = buildLaunchdPlistXml({
    ...macSpec,
    envPath: "/usr/bin:/bin",
    shell: "/bin/zsh",
  });
  assert.ok(plist.includes(`<string>${MACOS_LAUNCHD_LABEL}</string>`));
  assert.ok(plist.includes("/Users/dev/cfg &amp; &lt;1&gt;"));
  assert.ok(plist.includes("--autostart-service"));
  assert.ok(plist.includes("--no-terminal"));
  assert.ok(plist.includes("--lock-machine-config"));
  assert.ok(plist.includes("/opt/homebrew/bin"));
  assert.ok(plist.includes("<key>WorkingDirectory</key>\n  <string>/Users/dev</string>"));
  assert.equal(plist.includes("SECRET_SHOULD_NOT_LEAK"), false);

  // Windows Task XML sets InteractiveToken/LeastPrivilege, PT0S, PT1M restart, battery flags false, conhost --headless, UTF-16LE BOM
  const winSpec = resolveAutostartSpec({
    argv: ["--install-autostart"],
    platform: "win32",
    homeDir: "C:\\Users\\ryan & Co",
    execPath: "C:\\Program Files\\nodejs\\node.exe",
    scriptPath: "C:\\agyremote\\server.js",
    env: { AGYREMOTE_CONFIG_DIR: "C:\\Users\\ryan & Co\\.config\\agyremote" },
  });
  const { xmlText, xmlBuffer } = buildWindowsTaskXml({
    ...winSpec,
    userId: "DESKTOP\\ryan",
  });
  assert.equal(xmlBuffer[0], 0xff);
  assert.equal(xmlBuffer[1], 0xfe);
  assert.ok(xmlText.includes('encoding="UTF-16"'));
  assert.ok(xmlText.includes("<LogonType>InteractiveToken</LogonType>"));
  assert.ok(xmlText.includes("<RunLevel>LeastPrivilege</RunLevel>"));
  assert.ok(xmlText.includes("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>"));
  assert.ok(xmlText.includes("<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"));
  assert.ok(xmlText.includes("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>"));
  assert.ok(xmlText.includes("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>"));
  assert.ok(xmlText.includes("<Interval>PT1M</Interval>"));
  assert.ok(xmlText.includes("<Command>%SystemRoot%\\System32\\conhost.exe</Command>"));
  assert.ok(xmlText.includes("--headless"));
  assert.ok(xmlText.includes("--log-file"));
  assert.ok(xmlText.includes("C:\\Users\\ryan &amp; Co"));

  // Linux systemd unit quotes ExecStart and escapes % characters distinctly from Hub unit
  const linuxUnit = buildLinuxSystemdUnit({
    execPath: "/usr/bin/node",
    scriptPath: "/home/u/agyremote/server.js",
    spokeArgs: ["--spoke", "--autostart-service", "--config-dir", "/home/u/.config/%test/agy"],
    homeDir: "/home/u",
    envPath: "/usr/bin",
  });
  assert.ok(linuxUnit.includes("WorkingDirectory=%h"));
  assert.ok(linuxUnit.includes("Restart=on-failure"));
  assert.ok(linuxUnit.includes("/home/u/.config/%%test/agy"));
  assert.ok(LINUX_SYSTEMD_UNIT !== "agyremote.service");
});

test("installSpokeAutostart requires spoke.json and supports install/uninstall on darwin, win32 (with HKCU fallback), and linux", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-autostart-test-"));
  try {
    // Refuses install when spoke.json does not exist
    assert.throws(
      () =>
        installSpokeAutostart({
          platform: "linux",
          homeDir: tmpDir,
          configDir: path.join(tmpDir, "unpaired-cfg"),
          execPath: "/usr/bin/node",
          scriptPath: "/app/server.js",
        }),
      /not paired yet/i,
    );

    const cfgDir = path.join(tmpDir, "cfg");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, "spoke.json"), '{"token":"pc.1234"}\n', "utf8");

    // macOS install & uninstall with mocked launchctl and nvm warning
    const macCalls = [];
    const macRes = installSpokeAutostart({
      platform: "darwin",
      homeDir: tmpDir,
      configDir: cfgDir,
      execPath: "/Users/u/.nvm/versions/node/v22.0.0/bin/node",
      scriptPath: "/app/server.js",
      uid: 501,
      execFileSyncFn: (cmd, args) => {
        macCalls.push([cmd, args]);
      },
    });
    assert.equal(macRes.ok, true);
    assert.equal(macRes.backend, "launchd");
    assert.ok(macRes.warnings.some((w) => w.includes("nvm")));
    assert.ok(fs.existsSync(macRes.targetPath));
    assert.ok(macCalls.some(([c, a]) => c === "launchctl" && a[0] === "bootstrap" && a[1] === "gui/501"));

    uninstallSpokeAutostart({
      platform: "darwin",
      homeDir: tmpDir,
      uid: 501,
      execFileSyncFn: (cmd, args) => {
        macCalls.push([cmd, args]);
      },
    });
    assert.equal(fs.existsSync(macRes.targetPath), false);

    // Windows install falling back to HKCU Run when schtasks denies access
    const winCalls = [];
    const beforeCwdEntries = new Set(fs.readdirSync(process.cwd()));
    const winRes = installSpokeAutostart({
      platform: "win32",
      homeDir: tmpDir,
      tempDir: tmpDir,
      skipPairedCheck: true,
      configDir: cfgDir,
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      scriptPath: "C:\\agyremote\\server.js",
      execFileSyncFn: (cmd, args) => {
        winCalls.push([cmd, args]);
        if (cmd === "schtasks.exe" && args[0] === "/Create") {
          throw new Error("ACCESS DENIED");
        }
      },
    });
    assert.equal(winRes.ok, true);
    assert.equal(winRes.backend, "hkcu-run");
    assert.equal(winRes.registryKey, WINDOWS_RUN_KEY);
    assert.ok(winCalls.some(([c, a]) => c === "reg.exe" && a[0] === "add" && a[2] === "/v" && a[3] === WINDOWS_TASK_NAME));
    const newCwdEntries = fs.readdirSync(process.cwd()).filter((n) => !beforeCwdEntries.has(n));
    assert.deepEqual(newCwdEntries, [], "win32-on-POSIX autostart test must not leak directories in process.cwd()");

    uninstallSpokeAutostart({
      platform: "win32",
      homeDir: tmpDir,
      execFileSyncFn: (cmd, args) => {
        winCalls.push([cmd, args]);
      },
    });
    assert.ok(winCalls.some(([c, a]) => c === "schtasks.exe" && a[0] === "/Delete"));
    assert.ok(winCalls.some(([c, a]) => c === "reg.exe" && a[0] === "delete"));

    // Linux systemd user install & uninstall
    const linuxCalls = [];
    const linuxRes = installSpokeAutostart({
      platform: "linux",
      homeDir: tmpDir,
      configDir: cfgDir,
      execPath: "/usr/bin/node",
      scriptPath: "/app/server.js",
      execFileSyncFn: (cmd, args) => {
        linuxCalls.push([cmd, args]);
      },
    });
    assert.equal(linuxRes.ok, true);
    assert.equal(linuxRes.backend, "systemd-user");
    assert.ok(fs.existsSync(linuxRes.targetPath));
    assert.ok(linuxCalls.some(([c, a]) => c === "systemctl" && a.includes("enable") && a.includes(LINUX_SYSTEMD_UNIT)));
    assert.ok(linuxCalls.some(([c, a]) => c === "systemctl" && a.includes("restart") && a.includes(LINUX_SYSTEMD_UNIT)));

    // Verify default scriptPath resolves to server.js and systemd escaping handles $
    const defaultSpec = resolveAutostartSpec({ platform: "linux", homeDir: tmpDir, configDir: cfgDir });
    assert.ok(defaultSpec.scriptPath.endsWith("server.js"));
    const dollarUnit = buildLinuxSystemdUnit({
      execPath: "/usr/bin/node",
      scriptPath: "/srv/app$1/server.js",
      spokeArgs: ["--spoke"],
      homeDir: tmpDir,
      envPath: "/usr/bin",
    });
    assert.ok(dollarUnit.includes("/srv/app$$1/server.js"));

    uninstallSpokeAutostart({
      platform: "linux",
      homeDir: tmpDir,
      execFileSyncFn: (cmd, args) => {
        linuxCalls.push([cmd, args]);
      },
    });
    assert.equal(fs.existsSync(linuxRes.targetPath), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveAutostartSpec preserves --auto-update across platforms and strips it with --lock-machine-config", () => {
  const macSpec = resolveAutostartSpec({
    argv: ["--install-autostart", "--auto-update", "--config-dir", "/Users/dev/.config/agy-spoke"],
    platform: "darwin",
    homeDir: "/Users/dev",
    execPath: "/usr/local/bin/node",
    scriptPath: "/Users/dev/agyremote/server.js",
  });
  assert.ok(macSpec.spokeArgs.includes("--auto-update"));
  const macPlist = buildLaunchdPlistXml(macSpec);
  assert.ok(macPlist.includes("<string>--auto-update</string>"));

  const winSpec = resolveAutostartSpec({
    argv: ["--install-autostart", "--auto-update", "--config-dir", "C:\\Users\\ryan\\.config\\agy-spoke"],
    platform: "win32",
    homeDir: "C:\\Users\\ryan",
    execPath: "C:\\Program Files\\nodejs\\node.exe",
    scriptPath: "C:\\agyremote\\server.js",
  });
  assert.ok(winSpec.spokeArgs.includes("--auto-update"));
  const winXml = buildWindowsTaskXml({ ...winSpec, userId: "DESKTOP\\ryan" }).xmlText;
  assert.ok(winXml.includes("--auto-update"));

  const linuxUnit = buildLinuxSystemdUnit(
    resolveAutostartSpec({
      argv: ["--install-autostart", "--auto-update", "--config-dir", "/home/u/.config/agy-spoke"],
      platform: "linux",
      homeDir: "/home/u",
      execPath: "/usr/bin/node",
      scriptPath: "/home/u/agyremote/server.js",
    }),
  );
  assert.ok(linuxUnit.includes("--auto-update"));

  const lockedSpec = resolveAutostartSpec({
    argv: ["--install-autostart", "--auto-update", "--lock-machine-config", "--config-dir", "/home/u/.config/agy-spoke"],
    platform: "linux",
    homeDir: "/home/u",
    execPath: "/usr/bin/node",
    scriptPath: "/home/u/agyremote/server.js",
  });
  assert.ok(lockedSpec.spokeArgs.includes("--lock-machine-config"));
  assert.equal(lockedSpec.spokeArgs.includes("--auto-update"), false);
});
