import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { call, startHarness, type Harness } from "./harness.js";
import { EMAIL, PASSWORD, USER_ID, OTHER_USER_ID } from "./fake-beszel.js";

let h: Harness;

beforeEach(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.close();
});

const HAOS = "sysa00000000001";

describe("alert_create", () => {
  it("creates an alert for the logged-in user, resolving the system name", async () => {
    const r = await call(h, "alert_create", {
      system: "HaOS",
      name: "CPU",
      value: 90,
      min: 10,
    });
    expect(r.isError).toBe(false);
    expect(r.json.created).toMatchObject({
      system: { id: HAOS, name: "HaOS" },
      name: "CPU",
      value: 90,
      min: 10,
    });
    const post = h.fake.writes();
    expect(post).toHaveLength(1);
    expect(post[0]?.path).toBe("/api/collections/alerts/records");
    // The user comes from the login record, never from the caller.
    expect(post[0]?.body).toEqual({
      user: USER_ID,
      system: HAOS,
      name: "CPU",
      value: 90,
      min: 10,
    });
    expect(h.fake.alerts).toHaveLength(1);
  });

  it("accepts a system id and a case-insensitive name", async () => {
    const byId = await call(h, "alert_create", {
      system: HAOS,
      name: "Memory",
      value: 90,
    });
    expect(byId.isError).toBe(false);
    const byName = await call(h, "alert_create", {
      system: "unraid",
      name: "Disk",
      value: 85,
    });
    expect(byName.isError).toBe(false);
    expect(byName.json.created).toMatchObject({
      system: { id: "sysb00000000002" },
    });
  });

  it("uses 10 minutes by default and sends 0 for fields a type ignores", async () => {
    const cpu = await call(h, "alert_create", {
      system: "HaOS",
      name: "CPU",
      value: 90,
    });
    expect(cpu.json.created).toMatchObject({ min: 10 });
    const status = await call(h, "alert_create", {
      system: "HaOS",
      name: "Status",
      min: 5,
    });
    expect(status.json.created).toMatchObject({ value: 0, min: 5 });
    const systemd = await call(h, "alert_create", {
      system: "HaOS",
      name: "SystemdFailed",
    });
    expect(systemd.json.created).toMatchObject({ value: 0, min: 0 });
  });

  it("refuses a duplicate and points at alert_update, without writing", async () => {
    h.fake.addAlert({
      user: USER_ID,
      system: HAOS,
      name: "CPU",
      value: 80,
      min: 5,
      id: "existing0000001",
    });
    const r = await call(h, "alert_create", {
      system: "HaOS",
      name: "CPU",
      value: 90,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("already exists");
    expect(r.text).toContain("alert_update");
    expect(r.text).toContain("existing0000001");
    expect(h.fake.writes()).toHaveLength(0);
    expect(h.fake.alerts).toHaveLength(1);
  });

  it("does not treat another user's alert or another type as a duplicate", async () => {
    h.fake.addAlert({ user: OTHER_USER_ID, system: HAOS, name: "CPU", value: 1, min: 1 });
    h.fake.addAlert({ user: USER_ID, system: HAOS, name: "Memory", value: 1, min: 1 });
    const r = await call(h, "alert_create", {
      system: "HaOS",
      name: "CPU",
      value: 90,
    });
    expect(r.isError).toBe(false);
  });

  it("catches a duplicate created between the check and the write (unique index)", async () => {
    h.fake.beforeAlertCreate = () => {
      h.fake.addAlert({ user: USER_ID, system: HAOS, name: "CPU", value: 70, min: 3, id: "racewinner00001" });
    };
    const r = await call(h, "alert_create", {
      system: "HaOS",
      name: "CPU",
      value: 90,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("already exists");
    expect(r.text).toContain("racewinner00001");
  });

  it("rejects an unknown system and lists only systems the account can see", async () => {
    const r = await call(h, "alert_create", {
      system: "Nonexistent",
      name: "CPU",
      value: 90,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("No system matches");
    expect(r.text).toContain("HaOS");
    expect(r.text).not.toContain("Foreign");
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("does not resolve a system the account cannot access, even by id", async () => {
    const r = await call(h, "alert_create", {
      system: "sysf00000000006",
      name: "CPU",
      value: 90,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("No system matches");
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("rejects an ambiguous system name and names the candidates", async () => {
    const r = await call(h, "alert_create", {
      system: "Twin",
      name: "CPU",
      value: 90,
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("ambiguous");
    expect(r.text).toContain("sysd00000000004");
    expect(r.text).toContain("syse00000000005");
    expect(h.fake.writes()).toHaveLength(0);
    // The id still works.
    const ok = await call(h, "alert_create", {
      system: "sysd00000000004",
      name: "CPU",
      value: 90,
    });
    expect(ok.isError).toBe(false);
  });

  it("dry_run reports the plan and writes nothing", async () => {
    const r = await call(h, "alert_create", {
      system: "Oracle",
      name: "Disk",
      value: 85,
      dry_run: true,
    });
    expect(r.isError).toBe(false);
    expect(r.json.dry_run).toBe(true);
    expect(r.json.would_create).toMatchObject({
      system: { name: "Oracle" },
      name: "Disk",
      value: 85,
      min: 10,
    });
    expect(h.fake.writes()).toHaveLength(0);
    expect(h.fake.alerts).toHaveLength(0);
  });

  it.each([
    [{ name: "CPU" }, "needs a value"],
    [{ name: "CPU", value: 150 }, "must be"],
    [{ name: "CPU", value: 0 }, "must be"],
    [{ name: "CPU", value: -5 }, "must be"],
    [{ name: "Memory", value: 90, min: 0 }, "min"],
    [{ name: "Memory", value: 90, min: 61 }, "min"],
    [{ name: "Memory", value: 90, min: 2.5 }, "min"],
    [{ name: "Status", value: 1 }, "no threshold"],
    [{ name: "ContainerHealth", value: 1 }, "no threshold"],
    [{ name: "SystemdFailed", min: 5 }, "no duration"],
    [{ name: "NetworkMonitorCert", value: 14.5 }, "whole number"],
    [{ name: "NetworkMonitorCert", value: 14, min: 5 }, "no duration"],
    [{ name: "NetworkMonitorLoss", value: 100 }, "must be"],
    [{ name: "LoadAvg1", value: 0.05 }, "must be"],
    [{ name: "Bandwidth", value: 99999 }, "must be"],
  ])("validates %j before touching the network", async (args, message) => {
    const r = await call(h, "alert_create", { system: "HaOS", ...args });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(message);
    expect(h.fake.requests).toHaveLength(0);
  });

  it("rejects an unknown alert type via the schema", async () => {
    const r = await call(h, "alert_create", {
      system: "HaOS",
      name: "cpu-usage",
      value: 90,
    });
    expect(r.isError).toBe(true);
    expect(h.fake.requests).toHaveLength(0);
  });

  it("accepts every alert type with a valid setting", async () => {
    const cases: [string, Record<string, number>][] = [
      ["Status", { min: 1 }],
      ["CPU", { value: 90, min: 10 }],
      ["CPUIOWait", { value: 30 }],
      ["CPUSteal", { value: 10 }],
      ["Memory", { value: 90 }],
      ["Disk", { value: 85 }],
      ["Bandwidth", { value: 100 }],
      ["GPU", { value: 95 }],
      ["Temperature", { value: 80 }],
      ["LoadAvg1", { value: 10 }],
      ["LoadAvg5", { value: 8 }],
      ["LoadAvg15", { value: 6 }],
      ["Battery", { value: 20 }],
      ["ContainerHealth", {}],
      ["SystemdFailed", {}],
      ["NetworkMonitorLoss", { value: 5 }],
      ["NetworkMonitorCert", { value: 14 }],
    ];
    for (const [name, rest] of cases) {
      const r = await call(h, "alert_create", { system: "HaOS", name, ...rest });
      expect(r.isError, `${name}: ${r.text}`).toBe(false);
    }
    expect(h.fake.alerts).toHaveLength(cases.length);
  });
});

describe("alert_update", () => {
  const seed = () =>
    h.fake.addAlert({ user: USER_ID, system: HAOS, name: "CPU", value: 80, min: 5, id: "alertcpu0000001" });

  it("changes only the given field, by id", async () => {
    seed();
    const r = await call(h, "alert_update", { id: "alertcpu0000001", value: 90 });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({
      updated: true,
      changes: { value: { from: 80, to: 90 } },
      alert: { name: "CPU", value: 90, min: 5, system: { name: "HaOS" } },
    });
    const [patch] = h.fake.writes();
    expect(patch?.method).toBe("PATCH");
    expect(patch?.path).toBe("/api/collections/alerts/records/alertcpu0000001");
    expect(patch?.body).toEqual({ value: 90 });
  });

  it("finds the alert by system name and type, and sends only min", async () => {
    seed();
    const r = await call(h, "alert_update", { system: "HaOS", name: "CPU", min: 15 });
    expect(r.isError).toBe(false);
    expect(h.fake.writes()[0]?.body).toEqual({ min: 15 });
    expect(h.fake.alerts[0]).toMatchObject({ value: 80, min: 15 });
  });

  it("sends nothing when the values already match", async () => {
    seed();
    const r = await call(h, "alert_update", { id: "alertcpu0000001", value: 80, min: 5 });
    expect(r.isError).toBe(false);
    expect(r.json.updated).toBe(false);
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("dry_run shows the change and writes nothing", async () => {
    seed();
    const r = await call(h, "alert_update", { id: "alertcpu0000001", value: 95, dry_run: true });
    expect(r.json).toMatchObject({ dry_run: true, changes: { value: { from: 80, to: 95 } } });
    expect(h.fake.writes()).toHaveLength(0);
    expect(h.fake.alerts[0]).toMatchObject({ value: 80 });
  });

  it("explains a missing alert and points at alert_create", async () => {
    const r = await call(h, "alert_update", { system: "HaOS", name: "CPU", value: 90 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("alert_create");
    const byId = await call(h, "alert_update", { id: "doesnotexist001", value: 90 });
    expect(byId.isError).toBe(true);
    expect(byId.text).toContain("No alert with id");
  });

  it("cannot see or change another user's alert", async () => {
    h.fake.addAlert({ user: OTHER_USER_ID, system: HAOS, name: "CPU", value: 50, min: 1, id: "foreignalert001" });
    const r = await call(h, "alert_update", { id: "foreignalert001", value: 99 });
    expect(r.isError).toBe(true);
    expect(h.fake.writes()).toHaveLength(0);
    expect(h.fake.alerts[0]).toMatchObject({ value: 50 });
  });

  it.each([
    [{}, "Identify the alert"],
    [{ id: "alertcpu0000001", system: "HaOS", name: "CPU", value: 90 }, "not both"],
    [{ system: "HaOS", value: 90 }, "Pass both system and name"],
    [{ id: "alertcpu0000001" }, "Nothing to update"],
    [{ id: "alertcpu0000001", value: 500 }, "must be"],
    [{ id: "alertcpu0000001", min: 99 }, ""],
  ])("rejects bad input %j", async (args, message) => {
    seed();
    const r = await call(h, "alert_update", args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain(message);
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("rejects fields the alert type does not use", async () => {
    h.fake.addAlert({ user: USER_ID, system: HAOS, name: "Status", value: 0, min: 5, id: "alertstat000001" });
    h.fake.addAlert({ user: USER_ID, system: HAOS, name: "SystemdFailed", value: 0, min: 0, id: "alertsysd000001" });
    const a = await call(h, "alert_update", { id: "alertstat000001", value: 3 });
    expect(a.text).toContain("no threshold");
    const b = await call(h, "alert_update", { id: "alertsysd000001", min: 3 });
    expect(b.text).toContain("no duration");
    expect(h.fake.writes()).toHaveLength(0);
  });
});

describe("alert_delete", () => {
  const seed = () =>
    h.fake.addAlert({ user: USER_ID, system: "sysb00000000002", name: "Disk", value: 85, min: 10, id: "alertdisk000001" });

  it("deletes by id and says what it deleted", async () => {
    seed();
    const r = await call(h, "alert_delete", { id: "alertdisk000001" });
    expect(r.isError).toBe(false);
    expect(r.json.deleted).toMatchObject({
      id: "alertdisk000001",
      name: "Disk",
      value: 85,
      min: 10,
      system: { id: "sysb00000000002", name: "Unraid" },
    });
    expect(h.fake.writes()).toEqual([
      expect.objectContaining({ method: "DELETE", path: "/api/collections/alerts/records/alertdisk000001" }),
    ]);
    expect(h.fake.alerts).toHaveLength(0);
  });

  it("deletes by system name and type, and only that one", async () => {
    seed();
    h.fake.addAlert({ user: USER_ID, system: "sysb00000000002", name: "CPU", value: 90, min: 10 });
    const r = await call(h, "alert_delete", { system: "Unraid", name: "Disk" });
    expect(r.isError).toBe(false);
    expect(h.fake.alerts.map((a) => a.name)).toEqual(["CPU"]);
  });

  it("dry_run names the alert and deletes nothing", async () => {
    seed();
    const r = await call(h, "alert_delete", { id: "alertdisk000001", dry_run: true });
    expect(r.json).toMatchObject({ dry_run: true, would_delete: { name: "Disk", system: { name: "Unraid" } } });
    expect(h.fake.writes()).toHaveLength(0);
    expect(h.fake.alerts).toHaveLength(1);
  });

  it("reports a missing alert", async () => {
    const r = await call(h, "alert_delete", { system: "Unraid", name: "Disk" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("No Disk alert");
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("does not delete another user's alert", async () => {
    h.fake.addAlert({ user: OTHER_USER_ID, system: HAOS, name: "CPU", value: 50, min: 1, id: "foreignalert001" });
    const r = await call(h, "alert_delete", { id: "foreignalert001" });
    expect(r.isError).toBe(true);
    expect(h.fake.alerts).toHaveLength(1);
  });

  it("still deletes an alert whose system is no longer visible", async () => {
    h.fake.addAlert({ user: USER_ID, system: "sysf00000000006", name: "CPU", value: 50, min: 1, id: "orphanalert0001" });
    const r = await call(h, "alert_delete", { id: "orphanalert0001" });
    expect(r.isError).toBe(false);
    expect(r.json.deleted).toMatchObject({ system: { id: "sysf00000000006", name: "(unknown)" } });
  });

  it("requires exactly one way to identify the alert", async () => {
    seed();
    const none = await call(h, "alert_delete", {});
    expect(none.isError).toBe(true);
    const both = await call(h, "alert_delete", { id: "alertdisk000001", system: "Unraid", name: "Disk" });
    expect(both.isError).toBe(true);
    expect(h.fake.writes()).toHaveLength(0);
  });
});

describe("errors from Beszel", () => {
  const RAW = "RAW-DUMP-MARKER";

  it.each([
    [400, "400"],
    [401, "401"],
    [403, "403"],
    [404, "404"],
    [429, "429"],
    [500, "HTTP 500"],
  ])("maps %i to a readable message without the raw body", async (status, expected) => {
    h.fake.injected.push({
      method: "POST",
      path: "/collections/alerts/records",
      status,
      body: { message: RAW, data: { stuff: RAW } },
    });
    const r = await call(h, "alert_create", { system: "HaOS", name: "CPU", value: 90 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(expected);
    expect(r.text).not.toContain(RAW);
  });

  it("includes PocketBase's field messages for a 400, but not the submitted values", async () => {
    h.fake.injected.push({
      method: "POST",
      path: "/collections/alerts/records",
      status: 400,
      body: { message: "Failed to create record.", data: { min: { code: "x", message: "Must be no greater than 60." } } },
    });
    const r = await call(h, "alert_create", { system: "HaOS", name: "CPU", value: 90 });
    expect(r.text).toContain("min: Must be no greater than 60.");
  });

  it("explains a 404 when deleting", async () => {
    h.fake.addAlert({ user: USER_ID, system: HAOS, name: "CPU", value: 80, min: 5, id: "alertcpu0000001" });
    h.fake.injected.push({ method: "DELETE", path: "/records/", status: 404, body: { message: RAW } });
    const r = await call(h, "alert_delete", { id: "alertcpu0000001" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("already deleted");
    expect(r.text).not.toContain(RAW);
  });

  it("does not leak the password when the login fails", async () => {
    await h.close();
    h = await startHarness({ password: "wrong-password-xyz" });
    const r = await call(h, "alert_create", { system: "HaOS", name: "CPU", value: 90 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("login failed");
    expect(r.text).not.toContain("wrong-password-xyz");
    expect(r.text).not.toContain(EMAIL);
  });

  it("fails closed without credentials, before any request", async () => {
    await h.close();
    h = await startHarness({ email: undefined, password: undefined });
    for (const [tool, args] of [
      ["alert_create", { system: "HaOS", name: "CPU", value: 90 }],
      ["alert_update", { id: "alertcpu0000001", value: 90 }],
      ["alert_delete", { id: "alertcpu0000001" }],
      ["webhook_set", { mode: "add", urls: ["ntfy://ntfy.example.invalid/topic"] }],
    ] as const) {
      const r = await call(h, tool, args);
      expect(r.isError, tool).toBe(true);
      expect(r.text, tool).toContain("BESZEL_EMAIL and BESZEL_PASSWORD");
    }
    expect(h.fake.requests).toHaveLength(0);
  });

  it("reports an unreachable server without the URL", async () => {
    await h.fake.stop();
    const r = await call(h, "alert_create", { system: "HaOS", name: "CPU", value: 90 });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Could not reach Beszel");
    expect(r.text).not.toContain("127.0.0.1");
  });

  it("never echoes the password even when the server does", async () => {
    h.fake.injected.push({
      method: "POST",
      path: "/collections/alerts/records",
      status: 400,
      body: { message: "x", data: { min: { message: `bad ${PASSWORD} here` } } },
    });
    const r = await call(h, "alert_create", { system: "HaOS", name: "CPU", value: 90 });
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain(PASSWORD);
  });
});
