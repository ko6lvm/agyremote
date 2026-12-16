import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MCP_SECRETS_FILENAME,
  MCP_SERVERS_FILENAME,
  McpStore,
  RESERVED_MCP_SERVER_NAMES,
  discoverNativeMcpServers,
  expandMcpEnvironmentReferences,
  readAntigravityProfileMcpNames,
  readAntigravityUserMcpStatuses,
  setNativeAntigravityMcpEnabled,
  suggestMcpServerName,
  validateMcpServerName,
  validateMcpServerUrl,
} from "../lib/mcp_store.js";
import { pathLookupKey } from "../lib/projects.js";

function makeTempDir(prefix = "agyremote-mcp-store-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("validateMcpServerName, suggestMcpServerName, and validateMcpServerUrl enforce naming and URL rules", () => {
  assert.equal(validateMcpServerName(" linear "), "linear");
  assert.equal(validateMcpServerName("github_v2-beta"), "github_v2-beta");

  for (const reserved of RESERVED_MCP_SERVER_NAMES) {
    assert.throws(() => validateMcpServerName(reserved), (err) => err?.statusCode === 400);
  }
  for (const bad of ["", "Upper", "1start", "has space", "bad/slash", "a".repeat(49)]) {
    assert.throws(() => validateMcpServerName(bad), (err) => err?.statusCode === 400);
  }

  assert.equal(suggestMcpServerName("My GitHub MCP!"), "my-github-mcp-");
  assert.equal(suggestMcpServerName("123_Tool"), "tool");
  assert.equal(suggestMcpServerName("agyremote"), "mcp-server");
  assert.equal(suggestMcpServerName(""), "mcp-server");

  assert.equal(validateMcpServerUrl(" https://mcp.example.com/v1 "), "https://mcp.example.com/v1");
  assert.equal(validateMcpServerUrl("http://127.0.0.1:4100/mcp"), "http://127.0.0.1:4100/mcp");
  for (const badUrl of ["", "not a url", "ftp://example.com/mcp", "file:///etc/passwd"]) {
    assert.throws(() => validateMcpServerUrl(badUrl), (err) => err?.statusCode === 400);
  }
});

test("McpStore CRUD persists 0600 files, redacts/migrates secrets, invalidates OAuth on URL change, and cleans up on delete", () => {
  const tmpDir = makeTempDir();
  try {
    const configDir = path.join(tmpDir, "config");
    const store = new McpStore({ configDir, homeDir: tmpDir });

    // Create stdio server with a secret env var
    const created = store.saveServer(
      "context7",
      {
        enabled: true,
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@upstash/context7-mcp"],
          env: [
            { name: "PUBLIC_FLAG", value: "1", sensitive: false },
            { name: "CONTEXT7_API_KEY", value: "ctx-secret-123", sensitive: true },
          ],
        },
      },
      { requireNew: true },
    );

    // Duplicate requireNew fails with 409
    assert.throws(
      () =>
        store.saveServer(
          "context7",
          { transport: { type: "stdio", command: "npx", args: [], env: [] } },
          { requireNew: true },
        ),
      (err) => err?.statusCode === 409,
    );

    assert.equal(created.enabled, true);
    assert.ok(store.getPublicSnapshot().servers.context7);
    const pubEnv = Object.fromEntries(created.transport.env.map((v) => [v.name, v]));
    assert.equal(pubEnv.PUBLIC_FLAG.value, "1");
    assert.equal(pubEnv.CONTEXT7_API_KEY.value, "");
    assert.equal(pubEnv.CONTEXT7_API_KEY.valueRedacted, true);

    const materialized = store.getMaterializedServer("context7");
    assert.equal(
      materialized.transport.env.find((v) => v.name === "CONTEXT7_API_KEY")?.value,
      "ctx-secret-123",
    );

    if (process.platform !== "win32") {
      const srvMode = fs.statSync(path.join(configDir, MCP_SERVERS_FILENAME)).mode & 0o777;
      const secMode = fs.statSync(path.join(configDir, MCP_SECRETS_FILENAME)).mode & 0o777;
      assert.equal(srvMode, 0o600);
      assert.equal(secMode, 0o600);
    }

    // Create HTTP server with OAuth token + client secret + redacted secret preservation
    store.saveServer("linear", {
      enabled: true,
      transport: {
        type: "http",
        url: "https://mcp.linear.app/mcp",
        headers: [{ name: "X-Api-Key", value: "lin-header-secret", sensitive: true }],
        oauth: {
          enabled: true,
          clientId: "cid-1",
          clientSecret: { value: "oauth-cs-1", sensitive: true },
        },
      },
    });
    store.setOAuthToken("linear", {
      serverUrl: "https://mcp.linear.app/mcp",
      accessToken: "tok-linear-1",
      refreshToken: "ref-linear-1",
    });
    store.setProjectOverride("proj-alpha", "linear", false);

    // Rename while keeping URL preserves secrets, OAuth token, and project overrides
    store.saveServer(
      "linear_work",
      {
        enabled: true,
        transport: {
          type: "http",
          url: "https://mcp.linear.app/mcp",
          headers: [{ name: "X-Api-Key", value: "", sensitive: true, valueRedacted: true }],
          oauth: {
            enabled: true,
            clientId: "cid-1",
            clientSecret: { value: "", sensitive: true, valueRedacted: true },
          },
        },
      },
      { renameFrom: "linear" },
    );

    assert.equal(store.getMaterializedServer("linear"), null);
    assert.equal(store.getOAuthToken("linear"), null);
    const moved = store.getMaterializedServer("linear_work");
    assert.equal(moved.transport.headers[0].value, "lin-header-secret");
    assert.equal(moved.transport.oauth.clientSecret.value, "oauth-cs-1");
    assert.equal(store.getOAuthToken("linear_work")?.accessToken, "tok-linear-1");
    assert.equal(store.getPublicSnapshot().projectOverrides["proj-alpha"]?.linear_work?.enabled, false);
    assert.equal(store.getPublicSnapshot().projectOverrides["proj-alpha"]?.linear, undefined);

    // Explicit non-redacted empty value clears header secret; changing URL invalidates OAuth token
    store.saveServer("linear_work", {
      enabled: true,
      transport: {
        type: "http",
        url: "https://mcp.linear.app/v2",
        headers: [{ name: "X-Api-Key", value: "", sensitive: true }],
        oauth: { enabled: true },
      },
    });
    const afterUrlChange = store.getMaterializedServer("linear_work");
    assert.equal(afterUrlChange.transport.headers[0].value, "");
    assert.equal(store.getOAuthToken("linear_work"), null);

    // Reload from disk verifies persistence + toggle + delete cleanup
    store.setServerEnabled("context7", false);
    const reloaded = new McpStore({ configDir, homeDir: tmpDir });
    assert.equal(reloaded.getPublicSnapshot().servers.context7.enabled, false);
    assert.equal(reloaded.getMaterializedServer("linear_work").transport.url, "https://mcp.linear.app/v2");

    reloaded.deleteServer("linear_work");
    assert.equal(reloaded.getMaterializedServer("linear_work"), null);
    assert.equal(reloaded.getPublicSnapshot().projectOverrides["proj-alpha"], undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("expandMcpEnvironmentReferences resolves ${VAR}, defaults, ~/, PATH binaries, and reports missing env omissions", () => {
  const tmpDir = makeTempDir();
  try {
    const binDir = path.join(tmpDir, "bin");
    fs.mkdirSync(binDir, { recursive: true });
    const toolPath = path.join(binDir, process.platform === "win32" ? "demo-mcp.cmd" : "demo-mcp");
    fs.writeFileSync(toolPath, "#!/bin/sh\necho ok\n", { mode: 0o755 });

    const homeToolDir = path.join(tmpDir, "tools");
    fs.mkdirSync(homeToolDir, { recursive: true });
    const homeTool = path.join(homeToolDir, "run.sh");
    fs.writeFileSync(homeTool, "#!/bin/sh\necho home\n", { mode: 0o755 });

    const envMap = {
      PRESENT_TOKEN: "tok-999",
      EMPTY_VAL: "",
      PATH: `${binDir}${path.delimiter}${process.env.PATH || ""}`,
    };

    const { servers, omitted } = expandMcpEnvironmentReferences(
      [
        {
          name: "resolved_stdio",
          enabled: true,
          transport: {
            type: "stdio",
            command: "demo-mcp",
            args: ["--flag=${env:UNSET_WITH_DEFAULT:-fallback-arg}", "~/tools/run.sh"],
            env: [
              { name: "AUTH", value: "Bearer ${PRESENT_TOKEN}", sensitive: true },
              { name: "OPT", value: "${EMPTY_VAL:-def-empty}", sensitive: false },
            ],
          },
        },
        {
          name: "home_cmd",
          enabled: true,
          transport: {
            type: "stdio",
            command: "~/tools/run.sh",
            args: [],
            env: [],
          },
        },
        {
          name: "missing_http",
          enabled: true,
          transport: {
            type: "http",
            url: "https://api.example.com/${MISSING_PATH_VAR}/mcp",
            headers: [{ name: "Authorization", value: "Bearer ${env:MISSING_TOKEN}", sensitive: true }],
          },
        },
      ],
      (k) => envMap[k],
      { resolveBinaries: true, homeDir: tmpDir, env: envMap },
    );

    assert.equal(servers.length, 2);
    assert.equal(servers[0].transport.command, fs.realpathSync(toolPath));
    assert.deepEqual(servers[0].transport.args, ["--flag=fallback-arg", "~/tools/run.sh"]);
    assert.equal(servers[0].transport.env[0].value, "Bearer tok-999");
    assert.equal(servers[0].transport.env[1].value, "def-empty");
    assert.equal(servers[1].transport.command, fs.realpathSync(homeTool));

    assert.equal(omitted.length, 1);
    assert.equal(omitted[0].name, "missing_http");
    assert.equal(omitted[0].reason, "missing_env");
    assert.deepEqual(omitted[0].missingVars.sort(), ["MISSING_PATH_VAR", "MISSING_TOKEN"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("McpStore project overrides resolve by projectId or cwd pathLookupKey and update fingerprint", () => {
  const tmpDir = makeTempDir();
  try {
    const configDir = path.join(tmpDir, "config");
    const repoCwd = path.join(tmpDir, "repo-one");
    fs.mkdirSync(repoCwd, { recursive: true });

    const store = new McpStore({ configDir, homeDir: tmpDir });
    store.saveServer("alpha", {
      enabled: true,
      transport: { type: "http", url: "https://alpha.example.com/mcp", headers: [] },
    });
    store.saveServer("beta", {
      enabled: false,
      transport: { type: "http", url: "https://beta.example.com/mcp", headers: [] },
    });

    const base = store.resolveEffectiveServers({});
    assert.deepEqual(
      base.servers.map((s) => s.name),
      ["alpha"],
    );
    assert.ok(base.fingerprint);

    // Override by projectId enables beta and disables alpha
    store.setProjectOverride("proj-123", "alpha", false);
    store.setProjectOverride("proj-123", "beta", true);
    const byId = store.resolveEffectiveServers({ projectId: "proj-123", cwd: repoCwd });
    assert.deepEqual(
      byId.servers.map((s) => s.name),
      ["beta"],
    );
    assert.notEqual(byId.fingerprint, base.fingerprint);

    // Override by cwd key works when projectId is absent
    const normKey = pathLookupKey(repoCwd);
    store.setProjectOverride(normKey, "beta", true);
    const byCwd = store.resolveEffectiveServers({ cwd: repoCwd });
    assert.deepEqual(
      byCwd.servers.map((s) => s.name),
      ["alpha", "beta"],
    );

    // Resetting override falls back to global enabled state
    store.setProjectOverride("proj-123", "alpha", null);
    store.setProjectOverride("proj-123", "beta", null);
    const resetRes = store.resolveEffectiveServers({ projectId: "proj-123" });
    assert.deepEqual(
      resetRes.servers.map((s) => s.name),
      ["alpha"],
    );
    assert.equal(resetRes.fingerprint, base.fingerprint);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("readAntigravityProfileMcpNames and discoverNativeMcpServers scan read-only without mutating files or keeping literal secrets", () => {
  const tmpDir = makeTempDir();
  try {
    const geminiConfig = path.join(tmpDir, ".gemini", "config");
    const pluginsDir = path.join(geminiConfig, "plugins");
    const opencodeDir = path.join(tmpDir, ".config", "opencode");
    fs.mkdirSync(path.join(pluginsDir, "enabled_plug"), { recursive: true });
    fs.mkdirSync(path.join(pluginsDir, "disabled_plug"), { recursive: true });
    fs.mkdirSync(path.join(pluginsDir, "chrome-devtools-plugin"), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, ".gemini", "antigravity-cli", "mcp", "chrome_devtools"), { recursive: true });
    fs.mkdirSync(opencodeDir, { recursive: true });

    const agyCfgPath = path.join(geminiConfig, "mcp_config.json");
    const agyRaw = JSON.stringify(
      {
        mcpServers: {
          sqlite: {
            command: "mcp-sqlite",
            args: ["--db", "local.db"],
            env: {
              DB_PASS: "literal-pw",
              MODE: "ro",
              KICAD_PYTHON: "/venv/bin/python",
              PYTHONPATH: "/usr/lib/python3",
            },
          },
          turned_off: { command: "off-mcp", disabled: true },
        },
      },
      null,
      2,
    );
    fs.writeFileSync(agyCfgPath, agyRaw);

    fs.writeFileSync(
      path.join(geminiConfig, "config.json"),
      JSON.stringify({
        plugins: {
          enabled_plug: { enabled: true },
          disabled_plug: { enabled: false },
          "chrome-devtools-plugin": { enabled: true },
        },
      }),
    );
    fs.writeFileSync(
      path.join(pluginsDir, "chrome-devtools-plugin", "plugin.json"),
      JSON.stringify({ name: "chrome-devtools-plugin", displayName: "Chrome DevTools" }),
    );
    fs.writeFileSync(
      path.join(tmpDir, ".gemini", "antigravity-cli", "mcp", "chrome_devtools", "click.json"),
      "{}",
    );
    fs.writeFileSync(
      path.join(tmpDir, ".gemini", "antigravity-cli", "mcp", "chrome_devtools", "navigate.json"),
      "{}",
    );

    const enabledPlugMcpPath = path.join(pluginsDir, "enabled_plug", "mcp_config.json");
    fs.writeFileSync(
      enabledPlugMcpPath,
      JSON.stringify({
        mcpServers: {
          docs: { url: "https://docs.example.com/mcp", headers: { Authorization: "Bearer secret-jwt", "X-Env": "${ENV_REF}" } },
          legacy_sse: { url: "https://sse.example.com/sse", type: "sse" },
        },
      }),
    );
    fs.writeFileSync(
      path.join(pluginsDir, "disabled_plug", "mcp_config.json"),
      JSON.stringify({ mcpServers: { hidden: { command: "hidden-cmd" } } }),
    );

    const ocCfgPath = path.join(opencodeDir, "opencode.json");
    const ocRaw = `{
      // OpenCode JSONC config
      "mcp": {
        "repo_grep": {
          "type": "local",
          "command": ["npx", "-y", "grep-mcp"],
          "environment": { "API_KEY": "oc-literal-key", "SAFE": "\${MY_SAFE}" },
        },
        "remote_linear": {
          "type": "remote",
          "url": "https://mcp.linear.app/mcp",
          "enabled": true,
        },
      },
    }`;
    fs.writeFileSync(ocCfgPath, ocRaw);

    // Antigravity native profile names exclude disabled servers and disabled plugins
    const profileNames = readAntigravityProfileMcpNames({ homeDir: tmpDir });
    assert.equal(profileNames.has("sqlite"), true);
    assert.equal(profileNames.has("turned_off"), false);
    assert.equal(profileNames.has("enabled_plug_docs"), true);
    assert.equal(profileNames.has("disabled_plug_hidden"), false);

    // Native discovery parses all formats, marks SSE unsupported, preserves ${ENV}, and strips literals
    const discovered = discoverNativeMcpServers({ homeDir: tmpDir });
    const byName = new Map(discovered.map((d) => [d.name, d]));

    assert.equal(byName.has("hidden"), false);
    assert.equal(byName.get("sqlite")?.canToggleNative, true);
    assert.equal(Boolean(byName.get("chrome_devtools")?.canToggleNative), false);
    assert.equal(Boolean(byName.get("docs")?.canToggleNative), false);
    assert.equal(Boolean(byName.get("repo_grep")?.canToggleNative), false);
    assert.equal(byName.get("sqlite")?.transport?.command, "mcp-sqlite");
    const sqliteDbPass = byName.get("sqlite")?.transport?.env?.find((v) => v.name === "DB_PASS");
    assert.equal(sqliteDbPass?.sensitive, true);
    assert.equal(sqliteDbPass?.value, "");
    assert.ok(byName.get("sqlite")?.valuesToEnter?.includes("DB_PASS"));
    assert.equal(byName.get("sqlite")?.valuesToEnter?.includes("MODE"), false);
    assert.equal(byName.get("sqlite")?.valuesToEnter?.includes("KICAD_PYTHON"), false);
    assert.equal(byName.get("sqlite")?.valuesToEnter?.includes("PYTHONPATH"), false);
    assert.equal(
      byName.get("sqlite")?.transport?.env?.find((v) => v.name === "KICAD_PYTHON")?.value,
      "/venv/bin/python",
    );
    assert.equal(
      byName.get("sqlite")?.transport?.env?.find((v) => v.name === "KICAD_PYTHON")?.sensitive,
      false,
    );

    const chromeDt = byName.get("chrome_devtools");
    assert.equal(chromeDt?.readOnlyNative, true);
    assert.equal(chromeDt?.displayName, "Chrome DevTools");
    assert.equal(chromeDt?.agent, "Antigravity plugin");
    assert.equal(chromeDt?.toolCount, 2);

    const plugDocs = byName.get("docs");
    assert.equal(plugDocs?.transport?.type, "http");
    assert.equal(plugDocs?.transport?.headers?.find((h) => h.name === "Authorization")?.value, "");
    assert.equal(plugDocs?.transport?.headers?.find((h) => h.name === "X-Env")?.value, "${ENV_REF}");
    assert.ok(plugDocs?.valuesToEnter?.includes("Authorization header"));

    assert.equal(byName.get("legacy_sse")?.unsupported, "sse");

    const ocGrep = byName.get("repo_grep");
    assert.equal(ocGrep?.provider, "opencode");
    assert.equal(ocGrep?.transport?.command, "npx");
    assert.deepEqual(ocGrep?.transport?.args, ["-y", "grep-mcp"]);
    assert.equal(ocGrep?.transport?.env?.find((v) => v.name === "API_KEY")?.value, "");
    assert.equal(ocGrep?.transport?.env?.find((v) => v.name === "SAFE")?.value, "${MY_SAFE}");

    const ocRemote = byName.get("remote_linear");
    assert.equal(ocRemote?.transport?.type, "http");
    assert.equal(ocRemote?.transport?.url, "https://mcp.linear.app/mcp");

    // Verify native files were never modified
    assert.equal(fs.readFileSync(agyCfgPath, "utf8"), agyRaw);
    assert.equal(fs.readFileSync(ocCfgPath, "utf8"), ocRaw);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("McpStore.getNativeShadowMap and setNativeAntigravityMcpEnabled detect shadows, validate names, and run agy mcp", async () => {
  const tmpDir = makeTempDir();
  try {
    const configDir = path.join(tmpDir, ".config", "agyremote");
    const geminiConfig = path.join(tmpDir, ".gemini", "config");
    const pluginsDir = path.join(geminiConfig, "plugins");
    const opencodeDir = path.join(tmpDir, ".config", "opencode");
    fs.mkdirSync(path.join(pluginsDir, "plug_one"), { recursive: true });
    fs.mkdirSync(opencodeDir, { recursive: true });

    const agyCfgPath = path.join(geminiConfig, "mcp_config.json");
    const writeAgyCfg = (serversMap) => {
      fs.writeFileSync(agyCfgPath, JSON.stringify({ mcpServers: serversMap }, null, 2));
    };
    writeAgyCfg({
      kicad: { command: "node", args: ["kicad.js"] },
      "My Server!": { command: "npx", args: ["-y", "my-srv"] },
      turned_off: { command: "off-mcp", disabled: true },
    });
    fs.writeFileSync(path.join(geminiConfig, "config.json"), JSON.stringify({ plugins: { plug_one: { enabled: true } } }));
    fs.writeFileSync(
      path.join(pluginsDir, "plug_one", "mcp_config.json"),
      JSON.stringify({ mcpServers: { docs: { url: "https://docs.example.com/mcp" } } }),
    );
    fs.writeFileSync(
      path.join(opencodeDir, "opencode.json"),
      `{ "mcp": { "oc_only": { "type": "remote", "url": "https://oc.example.com/mcp", "enabled": true } } }`,
    );

    const calls = [];
    const fakeExec = async (_cmd, args) => {
      calls.push(args);
      const raw = JSON.parse(fs.readFileSync(agyCfgPath, "utf8"));
      if (args[0] === "mcp" && args[1] === "disable" && raw.mcpServers[args[2]]) {
        raw.mcpServers[args[2]].disabled = true;
      } else if (args[0] === "mcp" && args[1] === "enable" && raw.mcpServers[args[2]]) {
        raw.mcpServers[args[2]].disabled = false;
      } else if (args[2] === "fail_case") {
        const err = new Error("exit 1");
        err.stderr = "boom";
        throw err;
      }
      fs.writeFileSync(agyCfgPath, JSON.stringify(raw, null, 2));
      return { stdout: "", stderr: "" };
    };

    const store = new McpStore({
      configDir,
      homeDir: tmpDir,
      getAgyBin: () => process.execPath,
      execFileFn: fakeExec,
    });
    store.saveServer("kicad", { enabled: false, transport: { type: "stdio", command: "node", args: ["kicad.js"] } });
    store.saveServer("my-server-", { enabled: true, transport: { type: "stdio", command: "npx", args: ["-y", "my-srv"] } });
    store.saveServer("turned_off", { enabled: true, transport: { type: "stdio", command: "off-mcp" } });
    store.saveServer("plug_one_docs", { enabled: true, transport: { type: "http", url: "https://docs.example.com/mcp" } });
    store.saveServer("oc_only", { enabled: true, transport: { type: "http", url: "https://oc.example.com/mcp" } });
    store.saveServer("agyremote_only", { enabled: true, transport: { type: "http", url: "https://only.example.com/mcp" } });

    const statuses = readAntigravityUserMcpStatuses({ homeDir: tmpDir });
    assert.equal(statuses.get("kicad")?.disabled, false);
    assert.equal(statuses.get("turned_off")?.disabled, true);

    const shadows = store.getNativeShadowMap();
    assert.deepEqual(shadows.kicad, {
      provider: "agy",
      agent: "Antigravity",
      name: "kicad",
      enabled: true,
      canToggleNative: true,
    });
    assert.deepEqual(shadows["my-server-"], {
      provider: "agy",
      agent: "Antigravity",
      name: "My Server!",
      enabled: true,
      canToggleNative: true,
    });
    assert.deepEqual(shadows.turned_off, {
      provider: "agy",
      agent: "Antigravity",
      name: "turned_off",
      enabled: false,
      canToggleNative: true,
    });
    assert.deepEqual(shadows.plug_one_docs, {
      provider: "agy",
      agent: "Antigravity plugin",
      name: "plug_one_docs",
      enabled: true,
      canToggleNative: false,
    });
    assert.deepEqual(shadows.oc_only, {
      provider: "opencode",
      agent: "OpenCode",
      name: "oc_only",
      enabled: true,
      canToggleNative: false,
    });
    assert.equal(shadows.agyremote_only, undefined);

    // Invalid and missing names are rejected before spawning CLI
    for (const bad of ["", "-flag", "bad;cmd", "bad&cmd"]) {
      await assert.rejects(
        () => store.setNativeAntigravityMcpEnabled({ name: bad, enabled: false }),
        (err) => err?.statusCode === 400,
      );
    }
    await assert.rejects(
      () => store.setNativeAntigravityMcpEnabled({ name: "nonexistent", enabled: false }),
      (err) => err?.statusCode === 404,
    );

    const disRes = await store.setNativeAntigravityMcpEnabled({ name: "kicad", enabled: false });
    assert.deepEqual(disRes, { ok: true, name: "kicad", enabled: false, disabled: true });
    assert.deepEqual(calls.at(-1), ["mcp", "disable", "kicad"]);
    assert.equal(store.getNativeShadowMap().kicad?.enabled, false);

    const enRes = await store.setNativeAntigravityMcpEnabled({ name: "kicad", enabled: true });
    assert.deepEqual(enRes, { ok: true, name: "kicad", enabled: true, disabled: false });
    assert.deepEqual(calls.at(-1), ["mcp", "enable", "kicad"]);

    await assert.rejects(
      () =>
        setNativeAntigravityMcpEnabled({
          name: "kicad",
          enabled: false,
          homeDir: tmpDir,
          agyBin: process.execPath,
          execFileFn: async () => {
            const e = new Error("cmd failed");
            e.stderr = "permission denied";
            throw e;
          },
        }),
      (err) => err?.statusCode === 502 && /permission denied/.test(err.message),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
