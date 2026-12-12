#!/usr/bin/env node
/**
 * @cliwant/mcp-sam-gov — Model Context Protocol server for SAM.gov
 * + USAspending + Federal Register + eCFR + Grants.gov + GAO + wage/pricing.
 *
 * 52 keyless tools wrapping every public federal-contracting data
 * source that doesn't require an API key. Compatible with:
 *   - Claude Desktop  (claude_desktop_config.json)
 *   - Claude Code     (.mcp.json or `claude mcp add`)
 *   - Codex CLI       (~/.codex/config.toml)
 *   - Cursor          (Cursor settings → MCP)
 *   - Continue        (continue config)
 *   - Gemini CLI      (~/.gemini/settings.json)
 *
 * Transport: stdio by default, or optional Streamable HTTP for remote clients.
 * Auth: none built in (pass SAM_GOV_API_KEY env var to unlock higher SAM.gov
 * rate limits + archives older than ~12 months — optional).
 */
import { z } from "zod/v3";
import { SamGovClient } from "./sam-gov/index.js";
type ToolDef = {
    name: string;
    description: string;
    inputSchema: z.ZodTypeAny;
    handler?: (input: any, ctx: {
        sam: SamGovClient;
    }) => Promise<unknown>;
};
export declare const TOOLS: ToolDef[];
export declare function runTool(name: string, args: Record<string, unknown>, sam: SamGovClient): Promise<unknown>;
export declare function humanizeToolTitle(name: string): string;
/** Uniform MCP annotations for a tool: derived title + read-only / open-world hints. */
export declare function toolAnnotations(name: string): {
    title: string;
    readOnlyHint: true;
    openWorldHint: true;
};
/**
 * Hand-rolled Zod → JSON Schema converter (subset we use).
 */
export declare function zodToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown>;
export {};
//# sourceMappingURL=server.d.ts.map