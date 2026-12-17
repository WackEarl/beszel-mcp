import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ALERT_NAMES, ALERT_TYPES } from "../src/alert-types.js";
import { startHarness, type Harness } from "./harness.js";

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const READ_TOOLS = [
  "list_systems",
  "list_containers",
  "list_alerts",
  "list_alert_history",
  "query_system_stats",
  "query_container_stats",
];

const WRITE_TOOLS = ["alert_create", "alert_update", "alert_delete", "webhook_set"];

describe("tool list", () => {
  it("keeps the six read tools read-only and unchanged in name", async () => {
    const { tools } = await h.client.listTools();
    for (const name of READ_TOOLS) {
      const tool = tools.find((t) => t.name === name);
      expect(tool, name).toBeDefined();
      expect(tool?.annotations?.readOnlyHint, name).toBe(true);
    }
  });

  it("adds exactly the four write tools, none of them read-only", async () => {
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...READ_TOOLS, ...WRITE_TOOLS].sort());
    for (const name of WRITE_TOOLS) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.annotations?.readOnlyHint, name).toBe(false);
      expect(tool?.description, name).toBeTruthy();
    }
  });

  it("marks the tools that discard data as destructive", async () => {
    const { tools } = await h.client.listTools();
    const destructive = (name: string) =>
      tools.find((t) => t.name === name)?.annotations?.destructiveHint;
    expect(destructive("alert_delete")).toBe(true);
    expect(destructive("webhook_set")).toBe(true);
    expect(destructive("alert_create")).toBe(false);
    expect(destructive("alert_update")).toBe(false);
  });

  it("offers the Beszel alert types as an enum", async () => {
    const { tools } = await h.client.listTools();
    const create = tools.find((t) => t.name === "alert_create");
    const props = create?.inputSchema.properties as Record<string, { enum?: string[] }>;
    expect(props.name?.enum).toEqual([...ALERT_NAMES]);
    expect(create?.inputSchema.required).toEqual(["system", "name"]);
  });
});

describe("alert types", () => {
  it("match the select values of the Beszel alerts collection", () => {
    // henrygd/beszel 0_collections_snapshot_0_20_0.go (alerts.name) + 1791926360_network_monitor_cert_alert.go
    expect([...ALERT_NAMES].sort()).toEqual(
      [
        "Status", "CPU", "Memory", "Disk", "Temperature", "Bandwidth", "GPU",
        "LoadAvg1", "LoadAvg5", "LoadAvg15", "Battery", "ContainerHealth",
        "SystemdFailed", "CPUIOWait", "CPUSteal", "NetworkMonitorLoss",
        "NetworkMonitorCert",
      ].sort(),
    );
    expect(Object.keys(ALERT_TYPES)).toHaveLength(17);
  });
});
