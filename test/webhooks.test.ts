import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { call, startHarness, type Harness } from "./harness.js";
import { EMAIL, USER_ID } from "./fake-beszel.js";

let h: Harness;

beforeEach(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.close();
});

// Fake values: they only look like real Shoutrrr URLs.
const NTFY = "ntfy://user:SECRETPASS1@ntfy.example.invalid/alerts";
const GENERIC = "generic+https://hooks.example.invalid/services/SECRETTOKEN2";
const DISCORD = "discord://SECRETTOKEN3@123456789";
const SECRET_PARTS = ["SECRETPASS1", "SECRETTOKEN2", "SECRETTOKEN3", "hooks.example.invalid", "ntfy.example.invalid", "123456789"];

function fp(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 6);
}

function stored(): { settings: Record<string, unknown> } {
  return h.fake.userSettings[0] as unknown as { settings: Record<string, unknown> };
}

function expectNoSecrets(text: string): void {
  for (const part of SECRET_PARTS) {
    expect(text).not.toContain(part);
  }
}

describe("webhook_set", () => {
  it("replaces the list, keeps other settings, and never returns the URLs", async () => {
    const r = await call(h, "webhook_set", { mode: "replace", urls: [NTFY, GENERIC] });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({
      changed: true,
      added: 2,
      removed: 0,
      webhooks: [
        { index: 0, scheme: "ntfy", fingerprint: fp(NTFY) },
        { index: 1, scheme: "generic+https", fingerprint: fp(GENERIC) },
      ],
    });
    expectNoSecrets(r.text);
    expect(stored().settings).toEqual({
      chartTime: "1h",
      emails: [EMAIL],
      unitNet: 1,
      webhooks: [NTFY, GENERIC],
    });
    const [patch] = h.fake.writes();
    expect(patch?.method).toBe("PATCH");
    expect(patch?.path).toContain("/collections/user_settings/records/");
  });

  it("adds to the list without duplicates and without leaking stored URLs", async () => {
    stored().settings.webhooks = [NTFY];
    const r = await call(h, "webhook_set", { mode: "add", urls: [NTFY, DISCORD] });
    expect(r.json).toMatchObject({ changed: true, added: 1, removed: 0 });
    expectNoSecrets(r.text);
    expect(stored().settings.webhooks).toEqual([NTFY, DISCORD]);
  });

  it("sends nothing when the list already matches", async () => {
    stored().settings.webhooks = [NTFY];
    const r = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(r.json.changed).toBe(false);
    expect(h.fake.writes()).toHaveLength(0);
    const same = await call(h, "webhook_set", { mode: "replace", urls: [NTFY] });
    expect(same.json.changed).toBe(false);
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("removes by fingerprint and by full URL", async () => {
    stored().settings.webhooks = [NTFY, GENERIC, DISCORD];
    const byFp = await call(h, "webhook_set", { mode: "remove", urls: [fp(GENERIC)] });
    expect(byFp.json).toMatchObject({ changed: true, removed: 1 });
    expectNoSecrets(byFp.text);
    expect(stored().settings.webhooks).toEqual([NTFY, DISCORD]);
    const byUrl = await call(h, "webhook_set", { mode: "remove", urls: [NTFY] });
    expect(byUrl.json).toMatchObject({ changed: true, removed: 1 });
    expectNoSecrets(byUrl.text);
    expect(stored().settings.webhooks).toEqual([DISCORD]);
  });

  it("refuses to remove something that is not stored and changes nothing", async () => {
    stored().settings.webhooks = [NTFY];
    const r = await call(h, "webhook_set", { mode: "remove", urls: [NTFY, "abcdef"] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("abcdef");
    expect(h.fake.writes()).toHaveLength(0);
    expect(stored().settings.webhooks).toEqual([NTFY]);
    expectNoSecrets(r.text);
  });

  it("clears the list with replace and an empty list", async () => {
    stored().settings.webhooks = [NTFY, GENERIC];
    const r = await call(h, "webhook_set", { mode: "replace", urls: [] });
    expect(r.json).toMatchObject({ changed: true, removed: 2, webhooks: [] });
    expect(stored().settings.webhooks).toEqual([]);
    expect(stored().settings.chartTime).toBe("1h");
  });

  it("needs entries for add and remove", async () => {
    for (const mode of ["add", "remove"]) {
      const r = await call(h, "webhook_set", { mode, urls: [] });
      expect(r.isError, mode).toBe(true);
    }
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("creates the settings record when the user has none", async () => {
    h.fake.userSettings = [];
    const r = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(r.isError).toBe(false);
    const [post] = h.fake.writes();
    expect(post?.method).toBe("POST");
    expect(post?.body).toEqual({ user: USER_ID, settings: { webhooks: [NTFY] } });
  });

  it("dry_run shows the result and writes nothing", async () => {
    const r = await call(h, "webhook_set", { mode: "replace", urls: [NTFY], dry_run: true });
    expect(r.json).toMatchObject({ dry_run: true, would_change: true, added: 1 });
    expectNoSecrets(r.text);
    expect(h.fake.writes()).toHaveLength(0);
    expect(stored().settings.webhooks).toBeUndefined();
  });

  it("refuses to touch settings it cannot parse", async () => {
    stored().settings.webhooks = "not-a-list";
    const r = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("unexpected format");
    expect(h.fake.writes()).toHaveLength(0);
    (h.fake.userSettings[0] as unknown as { settings: unknown }).settings = ["x"];
    const r2 = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(r2.isError).toBe(true);
    expect(h.fake.writes()).toHaveLength(0);
  });

  it("enforces the list size", async () => {
    const many = Array.from({ length: 21 }, (_, i) => `ntfy://host${i}.example.invalid/t`);
    const r = await call(h, "webhook_set", { mode: "replace", urls: many });
    expect(r.isError).toBe(true);
    expect(h.fake.writes()).toHaveLength(0);
    stored().settings.webhooks = many.slice(0, 20);
    const add = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(add.isError).toBe(true);
    expect(add.text).toContain("At most 20");
  });

  it.each([
    ["https://hooks.example.invalid/SECRETTOKEN2", "Plain http(s)"],
    ["http://hooks.example.invalid/SECRETTOKEN2", "Plain http(s)"],
    ["ntfy://host/with space SECRETTOKEN2", "spaces"],
    ["not a url SECRETTOKEN2", "spaces"],
    ["SECRETTOKEN2", "Shoutrrr URL"],
    ["mailto:SECRETTOKEN2@example.invalid", "scheme://"],
  ])("rejects %s without echoing it", async (url, message) => {
    const r = await call(h, "webhook_set", { mode: "add", urls: [url] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(message);
    expect(r.text).not.toContain("SECRETTOKEN2");
    expect(h.fake.requests).toHaveLength(0);
  });

  it("scrubs webhook URLs from errors, even if Beszel echoes them", async () => {
    stored().settings.webhooks = [DISCORD];
    h.fake.injected.push({
      method: "PATCH",
      path: "/collections/user_settings/records/",
      status: 400,
      body: {
        message: "x",
        data: { settings: { code: "validation_invalid", message: `bad ${NTFY} and ${DISCORD}` } },
      },
    });
    const r = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("400");
    expectNoSecrets(r.text);
    expect(r.text).not.toContain("SECRETPASS1");
  });

  it("maps a 403 from Beszel to a readable message", async () => {
    h.fake.injected.push({
      method: "PATCH",
      path: "/collections/user_settings/records/",
      status: 403,
      body: { message: NTFY },
    });
    const r = await call(h, "webhook_set", { mode: "add", urls: [NTFY] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("403");
    expectNoSecrets(r.text);
  });
});
