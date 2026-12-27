import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { loadConfig, placeholder } from "../../src/server/config.js";
afterEach(() => {
  vi.unstubAllEnvs();
});
it("recognizes placeholders after trimming and case folding", () => {
  for (const value of [
    " CHANGE_ME ",
    "ChangeMe",
    "REPLACE-WITH-A-SECRET",
    "password",
  ])
    expect(placeholder(value)).toBe(true);
  expect(placeholder("a-unique-long-passphrase")).toBe(false);
});
it.each([
  "https://user@example.test",
  "https://files.example.test/path",
  "ftp://files.example.test",
  "https://files.example.test?q=1",
])("rejects a non-origin URL %s", (value) => {
  vi.stubEnv("ADMIN_ORIGIN", value);
  expect(() => loadConfig({ encryptionKey: Buffer.alloc(32) })).toThrow(
    /origin without/,
  );
});
it("requires distinct hostnames when ports differ and identical schemes", () => {
  const adminOrigin = new URL("https://admin.example.test");
  const config = { adminOrigin, encryptionKey: Buffer.alloc(32) };
  expect(() =>
    loadConfig({
      ...config,
      contentOrigin: new URL("https://admin.example.test:8080"),
    }),
  ).toThrow(/separate hostnames/);
  expect(() =>
    loadConfig({
      ...config,
      contentOrigin: new URL("http://files.example.test"),
    }),
  ).toThrow(/same scheme/);
});

function volume() {
  vi.stubEnv("SHARE_TOKEN_ENCRYPTION_KEY", undefined);
  const dataDirectory = mkdtempSync(join(tmpdir(), "bibliotheca-key-"));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true }));
  return { dataDirectory };
}

it("persists the same share key on restart and refuses a truncated key", () => {
  const config = volume();
  const first = loadConfig(config).encryptionKey;
  expect(first).toHaveLength(32);
  expect(loadConfig(config).encryptionKey).toEqual(first);
  writeFileSync(join(config.dataDirectory, "share.key"), "incomplete");
  expect(() => loadConfig(config)).toThrow(/Invalid share.key/);
});

it.each(["bibliotheca.sqlite", "artifact-library.sqlite"])(
  "refuses to silently generate a replacement key for %s",
  (file) => {
    const config = volume();
    writeFileSync(join(config.dataDirectory, file), "");
    expect(() => loadConfig(config)).toThrow(/Restore share.key/);
    vi.stubEnv("SHARE_TOKEN_ENCRYPTION_KEY", "restored-fixture-passphrase");
    expect(loadConfig(config).encryptionKey).toHaveLength(32);
    expect(existsSync(join(config.dataDirectory, "share.key"))).toBe(false);
  },
);

it.each([
  ["PORT", "0"],
  ["UPLOAD_LIMIT_BYTES", "-1"],
  ["SESSION_TTL_DAYS", "0.5"],
  ["STORAGE_LIMIT_BYTES", "NaN"],
])("rejects invalid %s before serving", (name, value) => {
  vi.stubEnv(name, value);
  expect(() => loadConfig({ encryptionKey: Buffer.alloc(32) })).toThrow(name);
});

it("refuses a bootstrap password longer than the login form accepts", () => {
  vi.stubEnv("ADMIN_PASSWORD", "x".repeat(1025));
  expect(() => loadConfig({ encryptionKey: Buffer.alloc(32) })).toThrow(
    /ADMIN_PASSWORD/,
  );
});

it("turns Access sign-in on only with all three settings and HTTPS", () => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const load = () =>
    loadConfig({ encryptionKey: Buffer.alloc(32) }).accessSignIn;
  expect(load()).toBeUndefined();
  vi.stubEnv("CLOUDFLARE_ACCESS_TEAM_DOMAIN", "https://team.example.com");
  expect(load).toThrow("together");
  vi.stubEnv("CLOUDFLARE_ACCESS_AUD", "audience");
  vi.stubEnv("CLOUDFLARE_ACCESS_OWNER_EMAIL", "owner@example.com");
  expect(load()?.teamDomain.origin).toBe("https://team.example.com");
  vi.stubEnv("CLOUDFLARE_ACCESS_TEAM_DOMAIN", "http://team.example.com");
  expect(load).toThrow("HTTPS");
});

it("accepts agent sign-in only with its own hostname and Access application", () => {
  const read = () =>
    loadConfig({ encryptionKey: Buffer.alloc(32) }).accessSignIn?.agents;
  vi.stubEnv("ADMIN_ORIGIN", "https://library.example.com");
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_ORIGIN", "https://agents.example.com");
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_AUD", "agent-audience");
  expect(read).toThrow("three Cloudflare Access");
  vi.stubEnv("CLOUDFLARE_ACCESS_TEAM_DOMAIN", "https://team.example.com");
  vi.stubEnv("CLOUDFLARE_ACCESS_AUD", "audience");
  vi.stubEnv("CLOUDFLARE_ACCESS_OWNER_EMAIL", "owner@example.com");
  expect(read()).toMatchObject({
    audience: "agent-audience",
    readFeedback: false,
  });
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_READ_FEEDBACK", "true");
  expect(read()?.readFeedback).toBe(true);
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_AUD", "audience");
  expect(read).toThrow("its own Access application");
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_AUD", "agent-audience");
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_ORIGIN", "https://library.example.com");
  expect(read).toThrow("hostname of its own");
  vi.stubEnv("CLOUDFLARE_ACCESS_AGENT_ORIGIN", "http://agents.example.com");
  expect(read).toThrow("HTTPS");
});
