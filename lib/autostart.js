import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getConfigDir } from "./config.js";

const DEFAULT_SERVER_SCRIPT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "server.js",
);

export const MACOS_LAUNCHD_LABEL = "org.ko6lvm.agyremote-spoke";
export const WINDOWS_TASK_NAME = "AgyRemoteSpoke";
export const WINDOWS_RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const LINUX_SYSTEMD_UNIT = "agyremote-spoke.service";

function parseCliFlag(argv = [], flag) {
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i] || "");
    if (a === flag && i + 1 < argv.length) return String(argv[i + 1] || "");
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1);
  }
  return "";
}

function expandWithPathMod(raw, homeDir, pathMod) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s === "~") return homeDir;
  if (s.startsWith("~/") || s.startsWith("~\\")) {
    return pathMod.join(homeDir, s.slice(2));
  }
  return pathMod.resolve(s);
}

export function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function systemdQuoteArg(arg) {
  const escaped = String(arg ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/%/g, "%%")
    .replace(/\$/g, "$$$$");
  return `"${escaped}"`;
}

function winQuoteArg(arg) {
  const s = String(arg ?? "");
  if (!s.length || /[\s"&<>|^()]/.test(s)) {
    return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
  }
  return s;
}

function buildMergedPosixPath(envPath = "", homeDir = os.homedir(), platform = process.platform) {
  const extras =
    platform === "darwin"
      ? [
          "/opt/homebrew/bin",
          "/opt/homebrew/sbin",
          "/usr/local/bin",
          `${homeDir}/.local/bin`,
          `${homeDir}/.npm-global/bin`,
          "/usr/bin",
          "/bin",
          "/usr/sbin",
          "/sbin",
        ]
      : [
          `${homeDir}/.local/bin`,
          `${homeDir}/.npm-global/bin`,
          "/usr/local/bin",
          "/usr/bin",
          "/bin",
        ];
  const seen = new Set();
  const out = [];
  for (const part of [...String(envPath || "").split(":"), ...extras]) {
    const clean = String(part || "").trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.join(":");
}

/** Resolve platform-aware paths and allowlisted non-secret spoke arguments for autostart manifests. */
export function resolveAutostartSpec({
  argv = [],
  platform = process.platform,
  homeDir = os.homedir(),
  env = process.env,
  execPath = process.execPath,
  scriptPath = "",
  configDir = "",
} = {}) {
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const rawConfigDir =
    configDir ||
    parseCliFlag(argv, "--config-dir") ||
    env?.AGYREMOTE_CONFIG_DIR ||
    pathMod.join(homeDir, ".config", "agyremote");
  const absConfigDir = expandWithPathMod(rawConfigDir, homeDir, pathMod);
  const spokePath = pathMod.join(absConfigDir, "spoke.json");

  const rawGeminiRoot = parseCliFlag(argv, "--gemini-root") || env?.AGYREMOTE_GEMINI_ROOT || "";
  const absGeminiRoot = rawGeminiRoot ? expandWithPathMod(rawGeminiRoot, homeDir, pathMod) : "";

  const rawLogFile = parseCliFlag(argv, "--log-file") || env?.AGYREMOTE_LOG_FILE || "";
  const defaultWinLog = platform === "win32" ? path.win32.join(absConfigDir, "logs", "spoke.log") : "";
  const absLogFile = rawLogFile ? expandWithPathMod(rawLogFile, homeDir, pathMod) : defaultWinLog;

  const noTerminal = argv.includes("--no-terminal");
  const lockMachineConfig = argv.includes("--lock-machine-config");
  const autoUpdate = argv.includes("--auto-update") && !lockMachineConfig;

  const spokeArgs = ["--spoke", "--autostart-service", "--config-dir", absConfigDir];
  if (absGeminiRoot) spokeArgs.push("--gemini-root", absGeminiRoot);
  if (noTerminal) spokeArgs.push("--no-terminal");
  if (lockMachineConfig) spokeArgs.push("--lock-machine-config");
  if (autoUpdate) spokeArgs.push("--auto-update");
  if (absLogFile) spokeArgs.push("--log-file", absLogFile);

  const absScriptPath = scriptPath ? pathMod.resolve(scriptPath) : DEFAULT_SERVER_SCRIPT_PATH;
  return {
    platform,
    homeDir,
    execPath,
    scriptPath: absScriptPath,
    absConfigDir,
    spokePath,
    absLogFile,
    spokeArgs,
  };
}

export function buildLaunchdPlistXml({
  label = MACOS_LAUNCHD_LABEL,
  execPath,
  scriptPath,
  spokeArgs = [],
  homeDir,
  envPath = "",
  shell = "/bin/zsh",
} = {}) {
  const args = [execPath, scriptPath, ...spokeArgs];
  const mergedPath = buildMergedPosixPath(envPath, homeDir, "darwin");
  const stdoutLog = path.posix.join(homeDir, "Library", "Logs", "AgyRemote", "spoke.stdout.log");
  const stderrLog = path.posix.join(homeDir, "Library", "Logs", "AgyRemote", "spoke.stderr.log");
  const argLines = args.map((a) => `      <string>${xmlEscape(a)}</string>`).join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${xmlEscape(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    argLines,
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  <string>${xmlEscape(homeDir)}</string>`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>PATH</key>",
    `    <string>${xmlEscape(mergedPath)}</string>`,
    "    <key>HOME</key>",
    `    <string>${xmlEscape(homeDir)}</string>`,
    "    <key>SHELL</key>",
    `    <string>${xmlEscape(shell || "/bin/zsh")}</string>`,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <dict>",
    "    <key>SuccessfulExit</key>",
    "    <false/>",
    "  </dict>",
    "  <key>ThrottleInterval</key>",
    "  <integer>10</integer>",
    "  <key>StandardOutPath</key>",
    `  <string>${xmlEscape(stdoutLog)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${xmlEscape(stderrLog)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

export function buildWindowsConhostArgs({ execPath, scriptPath, spokeArgs = [] } = {}) {
  return ["--headless", execPath, scriptPath, ...spokeArgs].map(winQuoteArg).join(" ");
}

export function buildWindowsTaskXml({
  execPath,
  scriptPath,
  spokeArgs = [],
  homeDir,
  userId = "",
} = {}) {
  const conhostArgs = buildWindowsConhostArgs({ execPath, scriptPath, spokeArgs });
  const userTag = userId ? `\n      <UserId>${xmlEscape(userId)}</UserId>` : "";
  const xmlText = [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    "  <RegistrationInfo>",
    "    <Description>AgyRemote Outbound Spoke Agent</Description>",
    "  </RegistrationInfo>",
    "  <Triggers>",
    "    <LogonTrigger>",
    "      <Enabled>true</Enabled>" + userTag,
    "    </LogonTrigger>",
    "  </Triggers>",
    "  <Principals>",
    '    <Principal id="Author">' + (userId ? `\n      <UserId>${xmlEscape(userId)}</UserId>` : ""),
    "      <LogonType>InteractiveToken</LogonType>",
    "      <RunLevel>LeastPrivilege</RunLevel>",
    "    </Principal>",
    "  </Principals>",
    "  <Settings>",
    "    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "    <AllowHardTerminate>true</AllowHardTerminate>",
    "    <StartWhenAvailable>true</StartWhenAvailable>",
    "    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>",
    "    <IdleSettings>",
    "      <StopOnIdleEnd>false</StopOnIdleEnd>",
    "      <RestartOnIdle>false</RestartOnIdle>",
    "    </IdleSettings>",
    "    <AllowStartOnDemand>true</AllowStartOnDemand>",
    "    <Enabled>true</Enabled>",
    "    <Hidden>true</Hidden>",
    "    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "    <Priority>4</Priority>",
    "    <RestartOnFailure>",
    "      <Interval>PT1M</Interval>",
    "      <Count>999</Count>",
    "    </RestartOnFailure>",
    "  </Settings>",
    "  <Actions Context=\"Author\">",
    "    <Exec>",
    "      <Command>%SystemRoot%\\System32\\conhost.exe</Command>",
    `      <Arguments>${xmlEscape(conhostArgs)}</Arguments>`,
    `      <WorkingDirectory>${xmlEscape(homeDir)}</WorkingDirectory>`,
    "    </Exec>",
    "  </Actions>",
    "</Task>",
    "",
  ].join("\r\n");
  // Windows schtasks /Create /XML strictly expects UTF-16LE with BOM for non-ASCII paths
  return {
    xmlText,
    xmlBuffer: Buffer.from("\uFEFF" + xmlText, "utf16le"),
  };
}

export function buildLinuxSystemdUnit({
  execPath,
  scriptPath,
  spokeArgs = [],
  homeDir,
  envPath = "",
} = {}) {
  const execLine = [execPath, scriptPath, ...spokeArgs].map(systemdQuoteArg).join(" ");
  const mergedPath = buildMergedPosixPath(envPath, homeDir, "linux");
  return [
    "[Unit]",
    "Description=AgyRemote Outbound Spoke Agent",
    "After=network-online.target",
    "",
    "[Service]",
    `ExecStart=${execLine}`,
    "WorkingDirectory=%h",
    `Environment=${systemdQuoteArg(`PATH=${mergedPath}`)}`,
    "Restart=on-failure",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/** Install a logon/background autostart entry for this already-paired AgyRemote spoke. */
export function installSpokeAutostart(opts = {}) {
  const spec = resolveAutostartSpec(opts);
  const {
    platform,
    homeDir,
    execPath,
    scriptPath,
    absConfigDir,
    spokePath,
    absLogFile,
    spokeArgs,
  } = spec;
  const fsMod = opts.fsMod || fs;
  const execFn = opts.execFileSyncFn || execFileSync;
  const env = opts.env || process.env;
  const warnings = [];

  if (!opts.skipPairedCheck && !fsMod.existsSync(spokePath)) {
    throw new Error(
      `Spoke is not paired yet (missing ${spokePath}). Run \`node server.js --pair\` first so credentials exist before enabling autostart.`,
    );
  }

  if (platform === "darwin") {
    if (execPath.includes("/.nvm/") || execPath.includes("/Cellar/")) {
      warnings.push(
        `Detected versioned Node path (${execPath}); re-run --install-autostart after upgrading Node.js.`,
      );
    }
    const plistDir = path.posix.join(homeDir, "Library", "LaunchAgents");
    const plistPath = path.posix.join(plistDir, `${MACOS_LAUNCHD_LABEL}.plist`);
    const logDir = path.posix.join(homeDir, "Library", "Logs", "AgyRemote");
    fsMod.mkdirSync(plistDir, { recursive: true });
    fsMod.mkdirSync(logDir, { recursive: true });

    const plistXml = buildLaunchdPlistXml({
      label: MACOS_LAUNCHD_LABEL,
      execPath,
      scriptPath,
      spokeArgs,
      homeDir,
      envPath: env?.PATH || "",
      shell: env?.SHELL || "/bin/zsh",
    });
    fsMod.writeFileSync(plistPath, plistXml, "utf8");

    const uid =
      opts.uid !== undefined
        ? opts.uid
        : typeof process.getuid === "function"
          ? process.getuid()
          : 501;
    const targets = [`gui/${uid}`, `user/${uid}`];
    for (const domain of targets) {
      try {
        execFn("launchctl", ["bootout", domain, plistPath], { stdio: "ignore" });
      } catch {
        // Ignore if not currently loaded
      }
    }
    let loaded = false;
    for (const domain of targets) {
      try {
        execFn("launchctl", ["bootstrap", domain, plistPath], { stdio: "pipe" });
        loaded = true;
        break;
      } catch {
        // Try next launchd domain
      }
    }
    if (!loaded) {
      try {
        execFn("launchctl", ["load", "-w", plistPath], { stdio: "pipe" });
        loaded = true;
      } catch (err) {
        warnings.push(`LaunchAgent written to ${plistPath}, but launchctl load failed: ${err?.message || err}`);
      }
    }
    return {
      ok: true,
      platform,
      backend: "launchd",
      targetPath: plistPath,
      loaded,
      warnings,
    };
  }

  if (platform === "win32") {
    const userId =
      env?.USERDOMAIN && env?.USERNAME
        ? `${env.USERDOMAIN}\\${env.USERNAME}`
        : env?.USERNAME || "";
    const { xmlBuffer } = buildWindowsTaskXml({
      execPath,
      scriptPath,
      spokeArgs,
      homeDir,
      userId,
    });
    const logDir =
      process.platform === "win32"
        ? path.win32.dirname(absLogFile)
        : opts.configDir
          ? path.join(path.resolve(opts.configDir), "logs")
          : "";
    if (logDir) {
      try {
        fsMod.mkdirSync(logDir, { recursive: true });
      } catch {
        // Non-fatal
      }
    }

    const tmpXml = path.join(
      opts.tempDir || os.tmpdir(),
      `agyremote-spoke-task-${process.pid}-${Date.now()}.xml`,
    );
    fsMod.writeFileSync(tmpXml, xmlBuffer);
    try {
      try {
        execFn("schtasks.exe", ["/Create", "/XML", tmpXml, "/TN", WINDOWS_TASK_NAME, "/F"], {
          stdio: "pipe",
          windowsHide: true,
        });
        try {
          execFn("schtasks.exe", ["/End", "/TN", WINDOWS_TASK_NAME], {
            stdio: "ignore",
            windowsHide: true,
          });
        } catch {
          // Ignore if task is not currently running
        }
        try {
          execFn("schtasks.exe", ["/Run", "/TN", WINDOWS_TASK_NAME], {
            stdio: "ignore",
            windowsHide: true,
          });
        } catch {
          // Will run automatically on logon
        }
        return {
          ok: true,
          platform,
          backend: "schtasks",
          taskName: WINDOWS_TASK_NAME,
          logFile: absLogFile,
          warnings,
        };
      } catch (taskErr) {
        // Fallback to HKCU Run key if local policy blocks non-admin Task Scheduler registration
        const runCmd = `${env?.SystemRoot || "C:\\Windows"}\\System32\\conhost.exe ${buildWindowsConhostArgs({ execPath, scriptPath, spokeArgs })}`;
        execFn(
          "reg.exe",
          ["add", WINDOWS_RUN_KEY, "/v", WINDOWS_TASK_NAME, "/t", "REG_SZ", "/d", runCmd, "/f"],
          { stdio: "pipe", windowsHide: true },
        );
        warnings.push(
          `Task Scheduler registration failed (${taskErr?.message || "access denied"}); installed HKCU Run fallback instead.`,
        );
        return {
          ok: true,
          platform,
          backend: "hkcu-run",
          registryKey: WINDOWS_RUN_KEY,
          logFile: absLogFile,
          warnings,
        };
      }
    } finally {
      try {
        fsMod.unlinkSync(tmpXml);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  // Linux (systemd --user) — distinct from Hub `agyremote.service`
  const unitDir = path.posix.join(homeDir, ".config", "systemd", "user");
  const unitPath = path.posix.join(unitDir, LINUX_SYSTEMD_UNIT);
  fsMod.mkdirSync(unitDir, { recursive: true });
  const unitBody = buildLinuxSystemdUnit({
    execPath,
    scriptPath,
    spokeArgs,
    homeDir,
    envPath: env?.PATH || "",
  });
  fsMod.writeFileSync(unitPath, unitBody, "utf8");
  let loaded = false;
  try {
    execFn("systemctl", ["--user", "daemon-reload"], { stdio: "pipe" });
    execFn("systemctl", ["--user", "enable", LINUX_SYSTEMD_UNIT], { stdio: "pipe" });
    execFn("systemctl", ["--user", "restart", LINUX_SYSTEMD_UNIT], { stdio: "pipe" });
    loaded = true;
  } catch (err) {
    warnings.push(
      `Unit written to ${unitPath}, but systemctl --user enable failed: ${err?.message || err}`,
    );
  }
  return {
    ok: true,
    platform,
    backend: "systemd-user",
    targetPath: unitPath,
    unitName: LINUX_SYSTEMD_UNIT,
    configDir: absConfigDir,
    loaded,
    warnings,
  };
}

/** Uninstall any AgyRemote spoke autostart service/task for this user. */
export function uninstallSpokeAutostart(opts = {}) {
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const fsMod = opts.fsMod || fs;
  const execFn = opts.execFileSyncFn || execFileSync;

  if (platform === "darwin") {
    const plistPath = path.posix.join(homeDir, "Library", "LaunchAgents", `${MACOS_LAUNCHD_LABEL}.plist`);
    const uid =
      opts.uid !== undefined
        ? opts.uid
        : typeof process.getuid === "function"
          ? process.getuid()
          : 501;
    for (const domain of [`gui/${uid}`, `user/${uid}`]) {
      try {
        execFn("launchctl", ["bootout", domain, plistPath], { stdio: "ignore" });
      } catch {
        // Ignore
      }
    }
    try {
      execFn("launchctl", ["unload", "-w", plistPath], { stdio: "ignore" });
    } catch {
      // Ignore
    }
    if (fsMod.existsSync(plistPath)) {
      fsMod.unlinkSync(plistPath);
    }
    return { ok: true, platform, backend: "launchd", targetPath: plistPath };
  }

  if (platform === "win32") {
    try {
      execFn("schtasks.exe", ["/End", "/TN", WINDOWS_TASK_NAME], { stdio: "ignore", windowsHide: true });
    } catch {
      // Ignore
    }
    try {
      execFn("schtasks.exe", ["/Delete", "/TN", WINDOWS_TASK_NAME, "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      // Ignore
    }
    try {
      execFn("reg.exe", ["delete", WINDOWS_RUN_KEY, "/v", WINDOWS_TASK_NAME, "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      // Ignore
    }
    return { ok: true, platform, backend: "schtasks+hkcu-run", taskName: WINDOWS_TASK_NAME };
  }

  const unitPath = path.posix.join(homeDir, ".config", "systemd", "user", LINUX_SYSTEMD_UNIT);
  try {
    execFn("systemctl", ["--user", "disable", "--now", LINUX_SYSTEMD_UNIT], { stdio: "ignore" });
  } catch {
    // Ignore
  }
  if (fsMod.existsSync(unitPath)) {
    fsMod.unlinkSync(unitPath);
  }
  try {
    execFn("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
  } catch {
    // Ignore
  }
  return { ok: true, platform, backend: "systemd-user", targetPath: unitPath };
}
