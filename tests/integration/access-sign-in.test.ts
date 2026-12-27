import { it, expect, vi, afterEach, beforeAll } from "vitest";
import request from "supertest";
import { generateKeyPair, exportJWK, SignJWT, type CryptoKey } from "jose";
import {
  setupApplication,
  adminHost,
  adminOrigin,
  contentHost,
} from "./fixtures.js";

const teamDomain = "https://team.cloudflareaccess.com";
const accessSignIn = {
  teamDomain: new URL(teamDomain),
  audience: "library-audience",
  ownerEmail: "Owner@example.com",
};
const header = "Cf-Access-Jwt-Assertion";

let teamKey: CryptoKey;
let otherKey: CryptoKey;
let published: object;

beforeAll(async () => {
  const team = await generateKeyPair("RS256");
  teamKey = team.privateKey;
  otherKey = (await generateKeyPair("RS256")).privateKey;
  published = {
    keys: [{ ...(await exportJWK(team.publicKey)), kid: "k1", alg: "RS256" }],
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function publishKeys() {
  const fetch = vi.fn(async (url: string | URL) => {
    expect(String(url)).toBe(`${teamDomain}/cdn-cgi/access/certs`);
    return Response.json(published);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function assertion(
  claims: Record<string, unknown> = {},
  { key = teamKey, expires = "5m" } = {},
) {
  return new SignJWT({ email: "owner@example.com", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer((claims.iss as string) ?? teamDomain)
    .setAudience((claims.aud as string) ?? "library-audience")
    .setExpirationTime(expires)
    .sign(key);
}

async function library() {
  publishKeys();
  const setup = await setupApplication({ accessSignIn });
  const browser = request.agent(setup.application.app);
  return { ...setup, browser };
}

it("gives the owner a normal session from a valid Access assertion", async () => {
  const { browser } = await library();
  const session = await browser
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, await assertion());
  expect(session.status).toBe(200);
  expect(session.headers["set-cookie"]?.[0]).toContain("HttpOnly");

  // Later requests use the session, and changes still need its CSRF token.
  await browser.get("/api/artifacts").set("Host", adminHost).expect(200);
  const folder = () =>
    browser
      .post("/api/folders")
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .send({ name: "Reports" });
  expect((await folder()).status).toBe(403);
  expect(
    (await folder().set("X-CSRF-Token", session.body.csrfToken)).status,
  ).toBe(201);
});

it.each([
  ["another person", () => assertion({ email: "someone@example.com" })],
  ["no email, as for a service token", () => assertion({ email: undefined })],
  ["another application", () => assertion({ aud: "other-audience" })],
  ["another team", () => assertion({ iss: "https://evil.example.com" })],
  ["an expired assertion", () => assertion({}, { expires: "-1m" })],
  ["a signature from another key", () => assertion({}, { key: otherKey })],
  ["an unsigned value", async () => "owner@example.com"],
])("refuses %s", async (_name, make) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { browser } = await library();
  const response = await browser
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, await make());
  expect(response.status).toBe(401);
  expect(response.headers["set-cookie"]).toBeUndefined();
});

it("says why a validly signed stranger was refused, without naming them", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { browser } = await library();
  await browser
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, await assertion({ email: "someone@example.com" }))
    .expect(401);
  expect(warn.mock.calls).toEqual([
    ["Access assertion rejected:", "not the owner"],
  ]);
});

it("asks for the password when the signing keys cannot be fetched", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { browser } = await library();
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("offline");
  });
  await browser
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, await assertion())
    .expect(401);
  expect(warn).toHaveBeenCalledWith(
    "Access assertion rejected:",
    "keys unavailable",
  );
});

it("ignores the header unless Access sign-in is configured", async () => {
  const fetch = publishKeys();
  const { application } = await setupApplication();
  await request(application.app)
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, await assertion())
    .expect(401);
  expect(fetch).not.toHaveBeenCalled();
});

it("opens nothing but the library session", async () => {
  const { application, browser } = await library();
  const token = await assertion();
  // Changes, clients and the content host do not accept the assertion itself.
  await browser
    .get("/api/artifacts")
    .set("Host", adminHost)
    .set(header, token)
    .expect(401);
  await browser
    .post("/mcp")
    .set("Host", adminHost)
    .set(header, token)
    .send({})
    .expect(401);
  await request(application.app)
    .get("/api/session")
    .set("Host", contentHost)
    .set(header, token)
    .expect(404);
});

it("points the owner to the Access logout when signing out", async () => {
  const { browser } = await library();
  const token = await assertion();
  const session = await browser
    .get("/api/session")
    .set("Host", adminHost)
    .set(header, token);
  const signOut = await browser
    .post("/api/logout")
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", session.body.csrfToken)
    .set(header, token);
  expect(signOut.body).toEqual({ signOutUrl: "/cdn-cgi/access/logout" });
  await browser.get("/api/artifacts").set("Host", adminHost).expect(401);
});

async function signedInByPassword() {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("offline");
  });
  const setup = await setupApplication({ accessSignIn });
  const change = (path: string) =>
    setup.admin
      .post(path)
      .set("Host", adminHost)
      .set("Origin", adminOrigin)
      .set("X-CSRF-Token", setup.csrfToken);
  return { ...setup, change };
}

const passwordChange = {
  current: "correct-password",
  password: "a-new-long-password",
};

it.each(["/api/logout", "/api/password"])(
  "%s ends the Access session even while the keys cannot be fetched",
  async (path) => {
    const { change } = await signedInByPassword();
    const response = await change(path)
      .set(header, await assertion())
      .send(path === "/api/password" ? passwordChange : {});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ signOutUrl: "/cdn-cgi/access/logout" });
  },
);

it.each(["/api/logout", "/api/password"])(
  "%s answers as before when the request did not come through Access",
  async (path) => {
    const { change } = await signedInByPassword();
    await change(path)
      .send(path === "/api/password" ? passwordChange : {})
      .expect(204);
  },
);
