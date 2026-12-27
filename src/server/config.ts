import path from "node:path";
import type { AccessSignIn } from "./access.js";
import fs from "node:fs";
import { randomBytes, createHash } from "node:crypto";

export interface AppConfig {
  port: number;
  dataDirectory: string;
  adminOrigin: URL;
  contentOrigin: URL;
  adminPassword: string;
  mcpBearerToken: string;
  encryptionKey: Buffer;
  uploadLimitBytes: number;
  storageLimitBytes: number;
  sessionTtlSeconds: number;
  shareSessionTtlSeconds: number;
  cookieSecure: boolean;
  trustProxy: boolean;
  accessSignIn?: AccessSignIn;
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(`${name} must be a positive integer`);
  return value;
}

function origin(raw: string): URL {
  const url = new URL(raw);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Expected an HTTP or HTTPS origin without credentials or path",
    );
  return url;
}

export function placeholder(value: string) {
  return /^(replace-with-|change[-_ ]?me$|password$|test-password$|test-mcp-token$|test-only-encryption-key$|browser-password$|browser-mcp-token$|browser-test-encryption-key$)/i.test(
    value.trim(),
  );
}

function loadKey(directory: string, configured?: string) {
  if (configured) return createHash("sha256").update(configured).digest();
  const file = path.join(directory, "share.key");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file)) {
    if (
      ["bibliotheca.sqlite", "artifact-library.sqlite"].some((name) =>
        fs.existsSync(path.join(directory, name)),
      )
    )
      throw new Error(
        "Restore share.key or supply the original SHARE_TOKEN_ENCRYPTION_KEY",
      );
    fs.writeFileSync(file, randomBytes(32), { mode: 0o600, flag: "wx" });
  }
  const key = fs.readFileSync(file);
  if (key.length !== 32) throw new Error("Invalid share.key");
  return key;
}

function accessSignIn(): AccessSignIn | undefined {
  const [team, audience, ownerEmail] = [
    "CLOUDFLARE_ACCESS_TEAM_DOMAIN",
    "CLOUDFLARE_ACCESS_AUD",
    "CLOUDFLARE_ACCESS_OWNER_EMAIL",
  ].map((name) => process.env[name]?.trim() ?? "");
  if (!team && !audience && !ownerEmail) return undefined;
  if (!team || !audience || !ownerEmail)
    throw new Error(
      "Set CLOUDFLARE_ACCESS_TEAM_DOMAIN, CLOUDFLARE_ACCESS_AUD and CLOUDFLARE_ACCESS_OWNER_EMAIL together",
    );
  const teamDomain = origin(team);
  if (teamDomain.protocol !== "https:")
    throw new Error("CLOUDFLARE_ACCESS_TEAM_DOMAIN must use HTTPS");
  return { teamDomain, audience, ownerEmail };
}

function agentSignIn(
  signIn: AccessSignIn | undefined,
  libraryOrigins: URL[],
): AccessSignIn | undefined {
  const [url, audience] = [
    "CLOUDFLARE_ACCESS_AGENT_ORIGIN",
    "CLOUDFLARE_ACCESS_AGENT_AUD",
  ].map((name) => process.env[name]?.trim() ?? "");
  if (!url && !audience) return signIn;
  if (!signIn || !url || !audience)
    throw new Error(
      "Agent sign-in needs CLOUDFLARE_ACCESS_AGENT_ORIGIN, CLOUDFLARE_ACCESS_AGENT_AUD and the three Cloudflare Access sign-in settings",
    );
  // A shared audience would let an agent's sign-in open a full owner session.
  if (audience === signIn.audience)
    throw new Error(
      "CLOUDFLARE_ACCESS_AGENT_AUD must belong to its own Access application",
    );
  const agentOrigin = origin(url);
  if (agentOrigin.protocol !== "https:")
    throw new Error("CLOUDFLARE_ACCESS_AGENT_ORIGIN must use HTTPS");
  if (
    libraryOrigins.some((used) => originHost(used) === originHost(agentOrigin))
  )
    throw new Error(
      "CLOUDFLARE_ACCESS_AGENT_ORIGIN needs a hostname of its own",
    );
  const readFeedback =
    process.env.CLOUDFLARE_ACCESS_AGENT_READ_FEEDBACK === "true";
  const writeComments =
    process.env.CLOUDFLARE_ACCESS_AGENT_WRITE_COMMENTS === "true";
  return {
    ...signIn,
    agents: { origin: agentOrigin, audience, readFeedback, writeComments },
  };
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const port = overrides.port ?? positiveInteger("PORT", 3000);
  const dataDirectory =
    overrides.dataDirectory ?? path.resolve(process.env.DATA_DIR || "data");
  const adminOrigin =
    overrides.adminOrigin ??
    origin(process.env.ADMIN_ORIGIN || `http://localhost:${port}`);
  const contentOrigin =
    overrides.contentOrigin ??
    origin(process.env.CONTENT_ORIGIN || adminOrigin.origin);
  if (adminOrigin.protocol !== contentOrigin.protocol)
    throw new Error("Both origins must use the same scheme");
  if (
    adminOrigin.hostname === contentOrigin.hostname &&
    adminOrigin.port !== contentOrigin.port
  )
    throw new Error("Use separate hostnames or one origin");
  for (const key of [
    "ADMIN_PASSWORD",
    "MCP_BEARER_TOKEN",
    "SHARE_TOKEN_ENCRYPTION_KEY",
  ]) {
    const value = process.env[key];
    if (value && (!value.trim() || placeholder(value)))
      throw new Error(`Replace the placeholder for ${key}`);
  }
  if ((process.env.ADMIN_PASSWORD?.length ?? 0) > 1024)
    throw new Error("ADMIN_PASSWORD must be at most 1024 characters");
  const base: AppConfig = {
    port,
    dataDirectory,
    adminOrigin,
    contentOrigin,
    adminPassword: process.env.ADMIN_PASSWORD || "",
    mcpBearerToken: process.env.MCP_BEARER_TOKEN || "",
    encryptionKey:
      overrides.encryptionKey ??
      loadKey(dataDirectory, process.env.SHARE_TOKEN_ENCRYPTION_KEY),
    accessSignIn: agentSignIn(accessSignIn(), [adminOrigin, contentOrigin]),
    uploadLimitBytes: positiveInteger("UPLOAD_LIMIT_BYTES", 25 * 1024 * 1024),
    storageLimitBytes: positiveInteger(
      "STORAGE_LIMIT_BYTES",
      1024 * 1024 * 1024,
    ),
    sessionTtlSeconds:
      process.env.SESSION_TTL_DAYS !== undefined
        ? positiveInteger("SESSION_TTL_DAYS", 7) * 24 * 60 * 60
        : process.env.SESSION_TTL_SECONDS !== undefined
          ? positiveInteger("SESSION_TTL_SECONDS", 7 * 24 * 60 * 60)
          : 7 * 24 * 60 * 60,
    shareSessionTtlSeconds: positiveInteger(
      "SHARE_SESSION_TTL_SECONDS",
      7 * 24 * 60 * 60,
    ),
    cookieSecure: adminOrigin.protocol === "https:",
    trustProxy: process.env.TRUST_PROXY === "true",
  };
  return { ...base, ...overrides };
}

export function originHost(origin: URL): string {
  return origin.host.toLowerCase();
}
