#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerTools } from "./tools.js";
import { registerWriteTools } from "./write-tools.js";

const server = new McpServer({
  name: "beszel-mcp-server",
  version: "1.1.0",
});

registerTools(server);
registerWriteTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
