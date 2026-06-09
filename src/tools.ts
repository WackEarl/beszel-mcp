import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  ensureAuthenticated,
  getClient,
} from "./pocketbase-client.js";

const paginationSchema = {
  page: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe("Page number (default: 1)"),
  per_page: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Number of results per page (default: 50)"),
  filter: z
    .string()
    .optional()
    .describe(
      "PocketBase filter string (e.g. \"name ~ 'server'\" or \"status = 'up'\")",
    ),
  sort: z
    .string()
    .optional()
    .describe("Sort order (e.g. \"-created\" for descending by created date)"),
};

const statsPaginationSchema = {
  page: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe("Page number (default: 1)"),
  per_page: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(100)
    .describe("Number of results per page (default: 100)"),
};

function toolResult(data: unknown) {
  const text = JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text" as const, text }],
    structuredContent: data as Record<string, unknown>,
  };
}

async function withClient<T>(fn: () => Promise<T>) {
  const client = getClient();
  await ensureAuthenticated(client);
  return fn();
}

export function registerTools(server: McpServer): void {
  server.registerTool(
    "list_systems",
    {
      title: "List Beszel Systems",
      description:
        "List all monitored systems in Beszel with their status and metadata.",
      inputSchema: z.object(paginationSchema),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ page, per_page, filter, sort }) =>
      toolResult(
        await withClient(() =>
          getClient().getList("systems", {
            page,
            perPage: per_page,
            filter,
            sort,
          }),
        ),
      ),
  );

  server.registerTool(
    "list_containers",
    {
      title: "List Beszel Containers",
      description:
        "List all monitored containers running on Beszel-managed systems.",
      inputSchema: z.object(paginationSchema),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ page, per_page, filter, sort }) =>
      toolResult(
        await withClient(() =>
          getClient().getList("containers", {
            page,
            perPage: per_page,
            filter,
            sort,
          }),
        ),
      ),
  );

  server.registerTool(
    "list_alerts",
    {
      title: "List Beszel Alerts",
      description:
        "List all configured alerts in Beszel including thresholds and notification settings.",
      inputSchema: z.object(paginationSchema),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ page, per_page, filter, sort }) =>
      toolResult(
        await withClient(() =>
          getClient().getList("alerts", {
            page,
            perPage: per_page,
            filter,
            sort,
          }),
        ),
      ),
  );

  server.registerTool(
    "list_alert_history",
    {
      title: "List Beszel Alert History",
      description: "List historical records of triggered alerts in Beszel.",
      inputSchema: z.object(paginationSchema),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ page, per_page, filter, sort }) =>
      toolResult(
        await withClient(() =>
          getClient().getList("alerts_history", {
            page,
            perPage: per_page,
            filter,
            sort,
          }),
        ),
      ),
  );

  server.registerTool(
    "query_system_stats",
    {
      title: "Query System Statistics",
      description:
        "Query time-series statistics for a specific system (CPU, memory, disk, network).",
      inputSchema: z.object({
        system_id: z.string().describe("The system ID to query statistics for"),
        start_time: z
          .string()
          .optional()
          .describe("Start time in ISO 8601 format (e.g. 2024-01-01T00:00:00Z)"),
        end_time: z
          .string()
          .optional()
          .describe("End time in ISO 8601 format"),
        ...statsPaginationSchema,
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ system_id, start_time, end_time, page, per_page }) => {
      const client = getClient();
      await ensureAuthenticated(client);

      const filters = [`system = '${system_id}'`];
      const timeFilter = client.buildTimeFilter("created", start_time, end_time);
      if (timeFilter) {
        filters.push(timeFilter);
      }

      return toolResult(
        await client.getList("system_stats", {
          page,
          perPage: per_page,
          filter: filters.join(" && "),
          sort: "-created",
        }),
      );
    },
  );

  server.registerTool(
    "query_container_stats",
    {
      title: "Query Container Statistics",
      description:
        "Query time-series statistics for a specific container (CPU, memory, network).",
      inputSchema: z.object({
        container_id: z
          .string()
          .describe("The container ID to query statistics for"),
        start_time: z
          .string()
          .optional()
          .describe("Start time in ISO 8601 format (e.g. 2024-01-01T00:00:00Z)"),
        end_time: z
          .string()
          .optional()
          .describe("End time in ISO 8601 format"),
        ...statsPaginationSchema,
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ container_id, start_time, end_time, page, per_page }) => {
      const client = getClient();
      await ensureAuthenticated(client);

      const filters = [`container = '${container_id}'`];
      const timeFilter = client.buildTimeFilter("created", start_time, end_time);
      if (timeFilter) {
        filters.push(timeFilter);
      }

      return toolResult(
        await client.getList("container_stats", {
          page,
          perPage: per_page,
          filter: filters.join(" && "),
          sort: "-created",
        }),
      );
    },
  );
}
