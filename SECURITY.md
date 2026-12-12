# Security Policy

`@cliwant/mcp-sam-gov` is a **keyless-first, read-only** MCP server: it writes
nothing and reads public US federal and state/local data. Most tools need no
credentials, but upstream API keys may be configured through environment
variables or a local `.env` file. It processes **untrusted input** — including
caller-supplied attachment URLs and remote HTTP requests — so we take security
seriously.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report privately via **GitHub Security Advisories**:
[github.com/cliwant/mcp-sam-gov/security/advisories/new](https://github.com/cliwant/mcp-sam-gov/security/advisories/new)
(repo → **Security** → **Report a vulnerability**). Include a description, the
affected version, and a minimal reproduction if possible.

We aim to acknowledge a report within **5 business days** and to ship a fix or a
mitigation for a confirmed high-severity issue promptly, crediting the reporter
unless anonymity is requested.

## Supported versions

The latest published `0.x` minor is supported. Pre-`1.0`, fixes land on `main`
and a new patch/minor release; there is no long-term back-porting yet.

## Threat model & hardening

The default transport runs as a local stdio subprocess of an MCP host (Claude
Desktop, Codex CLI, etc.). Optional Streamable HTTP mode accepts requests from
remote MCP clients. The HTTP mode has no built-in authentication or TLS: deploy
it only behind an authenticated TLS reverse proxy or on a private VPN. It
validates Host headers against `MCP_HTTP_ALLOWED_HOSTS`; configure
`MCP_HTTP_ALLOWED_ORIGINS` when Origin validation is needed. Browser clients
also need CORS headers from their reverse proxy. Notable surfaces and their
mitigations:

- **SSRF (attachment fetching).** `sam_fetch_attachment_text` fetches a
  caller-supplied URL. It is restricted by an allow-list: `https://` only, host
  must be `sam.gov`, `api.sam.gov`, or a `.sam.gov` subdomain. Because SAM's
  download endpoint 303-redirects to a time-signed S3 URL, redirects are
  followed but the **final** host is re-validated against a pinned allow-list
  (only `*.sam.gov` or SAM's specific S3 attachment bucket is accepted — not all
  of AWS S3; an unverifiable/hidden redirect target is rejected). Internal IPs, cloud-metadata endpoints (`169.254.169.254`),
  `localhost`/`[::1]`, non-`https` schemes, and userinfo/look-alike hosts are
  refused before any bytes are read back.
- **Resource exhaustion.** Attachment downloads are capped
  (`MAX_ATTACHMENT_BYTES`); DOCX/ZIP inflation is bounded (`maxOutputLength`) to
  defuse zip bombs; the hand-rolled ZIP/CSV/XML/RSS parsers are bounds-checked
  and fuzz-tested against hostile bytes (they return a classified error, never
  crash/hang/OOB).
- **API keys.** Most tools work without keys. Configured keys are read from the
  server's environment or `.env`; the `api_key_status` tool returns booleans,
  never key values. Do not commit credentials or bake them into container
  images. Use a secret manager and rotation for production deployments.
- **Remote HTTP exposure.** The HTTP server binds to loopback by default and
  checks Host headers against an allowlist. The Docker image binds inside the
  container and defaults the allowlist to loopback names. Publicly reachable
  deployments must provide TLS and authentication at a trusted reverse proxy;
  do not publish the unauthenticated app endpoint directly.
- **HTTP resource limits.** JSON bodies are parsed with Express's default
  request-size limit. Session state is in memory and the initial mode has no
  per-client rate, connection, or session quotas. Restrict access at the proxy
  or private network until those controls are added.
- **Truthful failure.** A degraded/unavailable upstream throws a classified
  error — it is never silently reported as "no results" (a CI lint enforces
  this), so a consumer is not misled into acting on a masked failure.

## Supply chain

Three runtime dependencies: `@modelcontextprotocol/sdk`, `unpdf`, `zod`. A
non-blocking CI job runs `npm audit --omit=dev` on every push for visibility.

`@modelcontextprotocol/sdk` bundles the HTTP transport stack (`express`,
`@hono/node-server`, `ajv`). Streamable HTTP mode imports and uses those
packages, so advisories in them are reachable in that mode. The lockfile pins
patched transitive versions with `package.json` overrides; review and update
those pins as upstream advisories change. `npm audit --omit=dev` currently
reports **0** production vulnerabilities. The CI audit job is visibility-only,
not a required merge gate.

## Scope

In scope: the server code in this repository (stdio and HTTP transports, tool
handlers, fetch/parse paths, input validation). Out of scope: vulnerabilities in
upstream data services, the MCP host/client, and the deployment's reverse proxy,
identity provider, or network controls.
