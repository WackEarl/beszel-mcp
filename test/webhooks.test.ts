import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { call, startHarness, type Harness } from "./harness.js";
import { EMAIL, USER_ID } from "./fake-beszel.js";
import { ToolError } from "../src/errors.js";
import { ALLOWED_WEBHOOK_SCHEMES, validateWebhookUrl } from "../src/webhooks.js";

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
    ["javascript:alert('SECRETTOKEN2')", "scheme://"],
    ["://hooks.example.invalid/SECRETTOKEN2", "Shoutrrr URL"],
    ["+https://hooks.example.invalid/SECRETTOKEN2", "Shoutrrr URL"],
  ])("rejects %s without echoing it", async (url, message) => {
    const r = await call(h, "webhook_set", { mode: "add", urls: [url] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(message);
    expect(r.text).not.toContain("SECRETTOKEN2");
    expect(h.fake.requests).toHaveLength(0);
  });

  // Allowlist: the part before "://", lower-cased, must be a Shoutrrr service
  // (or generic+http(s) / notifiarr+http(s)). Mirrors the Shoutrrr services of
  // Beszel v0.21.2 and current main (Shoutrrr v0.23 to v0.26), minus logger (Beszel never sets a Shoutrrr logger).
  describe("scheme allowlist", () => {
    const SERVICES = [
      "bark", "discord", "generic", "gotify", "googlechat", "hangouts", "homeassistant",
      "ifttt", "join", "lark", "matrix", "mattermost", "mqtt", "mqtts",
      "notifiarr", "ntfy", "opsgenie", "pagerduty", "pushbullet", "pushover",
      "rocketchat", "signal", "signalgrid", "slack", "smtp", "teams", "telegram",
      "twilio", "wecom", "xmpp", "xmpps", "zulip",
    ];
    const CUSTOM = ["generic+https", "generic+http", "notifiarr+https", "notifiarr+http"];

    it.each([...SERVICES, ...CUSTOM, "NTFY", "Generic+HTTPS"])(
      "accepts %s://",
      async (scheme) => {
        const url = `${scheme}://hooks.example.invalid/SECRETTOKEN2`;
        const r = await call(h, "webhook_set", { mode: "add", urls: [url], dry_run: true });
        expect(r.isError, r.text).toBe(false);
        expect(r.json).toMatchObject({ dry_run: true, would_change: true, added: 1 });
        expect(r.text).not.toContain("SECRETTOKEN2");
        expect(h.fake.writes()).toHaveLength(0);
      },
    );

    it("writes an allowed generic+http URL for real", async () => {
      const url = "generic+http://hooks.example.invalid/SECRETTOKEN2";
      const r = await call(h, "webhook_set", { mode: "add", urls: [url] });
      expect(r.json).toMatchObject({
        changed: true,
        webhooks: [{ scheme: "generic+http", fingerprint: fp(url) }],
      });
      expect(stored().settings.webhooks).toEqual([url]);
    });

    // Only the first "://" decides; a later one (a URL inside the query) must not matter.
    it("accepts an allowed scheme even when the query holds another ://", async () => {
      const accepted = "generic+https://h/p?u=https://x";
      const ok = await call(h, "webhook_set", { mode: "add", urls: [accepted], dry_run: true });
      expect(ok.isError, ok.text).toBe(false);
      expect(ok.json).toMatchObject({ dry_run: true, would_change: true, added: 1 });
    });

    it("refuses an unknown scheme even when the query holds an allowed ://", async () => {
      const rejected = "SECRETSCHEME://h/p?u=ntfy://x";
      const bad = await call(h, "webhook_set", { mode: "add", urls: [rejected], dry_run: true });
      expect(bad.isError).toBe(true);
      expect(bad.text).toContain("not one Beszel can send to");
      expect(h.fake.writes()).toHaveLength(0);
    });

    it("refuses logger, which Beszel never wires to a Shoutrrr logger", async () => {
      const r = await call(h, "webhook_set", {
        mode: "add",
        urls: ["logger://SECRETTOKEN2"],
        dry_run: true,
      });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("not one Beszel can send to");
      expect(r.text).not.toContain("SECRETTOKEN2");
    });

    it("names the allowlist and the Beszel versions in the webhook_set description", async () => {
      const { tools } = await h.client.listTools();
      const description = tools.find((t) => t.name === "webhook_set")?.description ?? "";
      expect(description).toContain(
        "Only schemes of the Shoutrrr services of Beszel v0.21.2 and current main " +
          "(Shoutrrr v0.23 to v0.26) are accepted (for example ntfy, discord, slack, " +
          "telegram, generic, generic+https, generic+http); other schemes such as file: or ftp: " +
          "are refused, and so are plain http(s) URLs.",
      );
    });

    it("exposes exactly 32 services plus the four custom forms", () => {
      expect(ALLOWED_WEBHOOK_SCHEMES).toHaveLength(32 + 4);
      expect(ALLOWED_WEBHOOK_SCHEMES).not.toContain("logger");
    });

    describe("validateWebhookUrl (direct)", () => {
      const CASES = [
        "SECRETSCHEME://hooks.example.invalid/SECRETTOKEN2",
        "file:///etc/SECRETTOKEN2",
        "generic+x://hooks.example.invalid/SECRETTOKEN2",
        "logger://hooks.example.invalid/SECRETTOKEN2",
        "https://hooks.example.invalid/SECRETTOKEN2",
        "ntfy://hooks.example.invalid/with space SECRETTOKEN2",
        "SECRETTOKEN2",
        "mailto:SECRETTOKEN2@example.invalid",
      ];

      it.each(CASES)("throws a ToolError for %s that names neither URL nor scheme", (url) => {
        let error: unknown;
        try {
          validateWebhookUrl(url);
        } catch (e) {
          error = e;
        }
        expect(error).toBeInstanceOf(ToolError);
        const message = (error as Error).message.toLowerCase();
        for (const leak of [
          "secrettoken2",
          "secretscheme",
          "hooks.example.invalid",
          "/etc/",
          "generic+x",
          "file:",
          "mailto",
        ]) {
          expect(message).not.toContain(leak);
        }
        expect(message).not.toContain(url.toLowerCase());
      });

      it("accepts allowed URLs without throwing", () => {
        expect(() => validateWebhookUrl("ntfy://host/topic")).not.toThrow();
        expect(() => validateWebhookUrl("generic+https://h/p?u=https://x")).not.toThrow();
      });

      it("rejects an unknown generic suffix", () => {
        expect(() => validateWebhookUrl("generic+x://h/p")).toThrow(
          /not one Beszel can send to/,
        );
      });
    });

    it.each([
      "file:///etc/passwd",
      "FILE:///etc/passwd",
      "file://hooks.example.invalid/SECRETTOKEN2",
      "javascript://hooks.example.invalid/%0aSECRETTOKEN2",
      "data://text/plain;base64,SECRETTOKEN2",
      "ftp://user:SECRETTOKEN2@hooks.example.invalid/x",
      "ssh://user:SECRETTOKEN2@hooks.example.invalid/x",
      "ws://hooks.example.invalid/SECRETTOKEN2",
      "SECRETSCHEME://hooks.example.invalid/SECRETTOKEN2",
      "generic+ftp://hooks.example.invalid/SECRETTOKEN2",
      "generic+x://hooks.example.invalid/SECRETTOKEN2",
      "logger://hooks.example.invalid/SECRETTOKEN2",
      "generic+file:///etc/SECRETTOKEN2",
      "generic+ntfy://hooks.example.invalid/SECRETTOKEN2",
      "generic+://hooks.example.invalid/SECRETTOKEN2",
      "generic++https://hooks.example.invalid/SECRETTOKEN2",
      "generic+https+x://hooks.example.invalid/SECRETTOKEN2",
      "ntfy+https://hooks.example.invalid/SECRETTOKEN2",
      "discord+http://hooks.example.invalid/SECRETTOKEN2",
      "notifiarr+ftp://hooks.example.invalid/SECRETTOKEN2",
      "ntfy.example://hooks.example.invalid/SECRETTOKEN2",
      "ntfy:foo://hooks.example.invalid/SECRETTOKEN2",
    ])("rejects %s by scheme, in every mode that validates, even as dry run", async (url) => {
      for (const mode of ["add", "replace"]) {
        for (const dry_run of [false, true]) {
          const r = await call(h, "webhook_set", { mode, urls: [NTFY, url], dry_run });
          expect(r.isError, `${mode} dry_run=${String(dry_run)}`).toBe(true);
          expect(r.text).toContain("not one Beszel can send to");
          expect(r.text).toContain("generic+https");
          const lower = r.text.toLowerCase();
          for (const leak of ["secrettoken2", "secretscheme", "hooks.example.invalid", "/etc/passwd", "secretpass1"]) {
            expect(lower).not.toContain(leak);
          }
          // Nothing was sent, not even to read the stored list.
          expect(h.fake.requests).toHaveLength(0);
        }
      }
    });

    it("still refuses plain http(s) with its own message", async () => {
      const r = await call(h, "webhook_set", {
        mode: "add",
        urls: ["HTTPS://hooks.example.invalid/SECRETTOKEN2"],
        dry_run: true,
      });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("Plain http(s)");
    });

    it("can still remove a stored entry that has a scheme outside the allowlist", async () => {
      const legacy = "file:///etc/SECRETTOKEN2";
      stored().settings.webhooks = [legacy, NTFY];
      const r = await call(h, "webhook_set", { mode: "remove", urls: [legacy] });
      expect(r.isError, r.text).toBe(false);
      expect(stored().settings.webhooks).toEqual([NTFY]);
      expect(r.text).not.toContain("SECRETTOKEN2");
    });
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
