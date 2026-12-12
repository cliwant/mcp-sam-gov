#!/usr/bin/env node
/**
 * Local Streamable HTTP smoke test. Uses only the key-status tool, so it does
 * not contact government APIs.
 *
 * Run after `npm run build` with `npm run test:http`.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  assert(address && typeof address === "object");
  const { port } = address;
  await new Promise((resolve, reject) => {
    probe.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function verifyDefaultStdio() {
  const client = new Client({ name: "stdio-default-smoke", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/server.js"],
    env: { ...process.env, MCP_TRANSPORT: "stdio" },
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert(tools.some((tool) => tool.name === "api_key_status"));
  await client.close();
}

await verifyDefaultStdio();

const port = await freePort();
const endpoint = new URL(`http://127.0.0.1:${port}/mcp`);
const child = spawn(process.execPath, ["dist/server.js"], {
  env: {
    ...process.env,
    MCP_TRANSPORT: "http",
    MCP_HTTP_HOST: "127.0.0.1",
    MCP_HTTP_PORT: String(port),
    MCP_HTTP_ALLOWED_HOSTS: "127.0.0.1,localhost",
    MCP_HTTP_ALLOWED_ORIGINS: "http://trusted.example",
  },
  stdio: ["ignore", "ignore", "pipe"],
});

let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});
const childExit = new Promise((resolve) => {
  child.once("exit", (code, signal) => resolve({ code, signal }));
});

async function waitUntilReady() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`HTTP server exited early (${child.exitCode}):\n${stderr}`);
    }
    try {
      const response = await fetch(endpoint, { method: "GET" });
      if (response.status === 400) return;
    } catch {
      // The listener may not have started yet.
    }
    await delay(100);
  }
  throw new Error(`HTTP server did not start in time:\n${stderr}`);
}

function makeClient(name) {
  const client = new Client({ name, version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(endpoint);
  return { client, transport };
}

const first = makeClient("http-smoke-first");
const second = makeClient("http-smoke-second");

try {
  await waitUntilReady();

  const rejectedOrigin = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Origin: "https://untrusted.example",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "origin-check", version: "1.0.0" },
      },
    }),
  });
  assert.equal(rejectedOrigin.status, 403, "unconfigured Origin should be rejected");

  const rejectedHostStatus = await new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        path: "/mcp",
        method: "GET",
        headers: { Host: "attacker.invalid" },
      },
      (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode));
      },
    );
    request.once("error", reject);
    request.end();
  });
  assert.equal(rejectedHostStatus, 403, "unconfigured Host should be rejected");

  await Promise.all([first.client.connect(first.transport), second.client.connect(second.transport)]);
  assert.ok(first.transport.sessionId, "first client should receive a session ID");
  assert.ok(second.transport.sessionId, "second client should receive a session ID");
  assert.notEqual(first.transport.sessionId, second.transport.sessionId, "clients need separate sessions");

  const [firstTools, secondTools] = await Promise.all([
    first.client.listTools(),
    second.client.listTools(),
  ]);
  assert(firstTools.tools.some((tool) => tool.name === "api_key_status"));
  assert(secondTools.tools.some((tool) => tool.name === "api_key_status"));

  const result = await first.client.callTool({ name: "api_key_status", arguments: {} });
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  assert.equal(payload.ok, true);
  assert(Array.isArray(payload.data.keys));

  for (const sessionId of [first.transport.sessionId, second.transport.sessionId]) {
    const response = await fetch(endpoint, {
      method: "DELETE",
      headers: {
        Accept: "application/json, text/event-stream",
        "Mcp-Session-Id": sessionId,
        "Mcp-Protocol-Version": "2025-11-25",
      },
    });
    assert.equal(response.status, 200, "DELETE should terminate the MCP session");
  }

  const expiredSession = await fetch(endpoint, {
    method: "GET",
    headers: {
      Accept: "text/event-stream",
      "Mcp-Session-Id": first.transport.sessionId,
    },
  });
  assert.equal(expiredSession.status, 404, "closed sessions should no longer be routable");

  console.log("HTTP smoke passed: sessions, tools, tool call, Host/Origin checks, and cleanup.");
} finally {
  await Promise.allSettled([first.client.close(), second.client.close()]);
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    const result = await Promise.race([childExit, delay(5_000).then(() => null)]);
    if (result === null) child.kill("SIGKILL");
  }
}
