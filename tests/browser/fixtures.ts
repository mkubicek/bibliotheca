import {
  test as base,
  expect,
  type FrameLocator,
  type Page,
} from "@playwright/test";
import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createApplication } from "../../src/server/app.js";

export { expect };
export const password = "browser-fixture-pass";
export const token = "fixture-bearer-value";

const servers = new Map<string, Server>();
/** Stops the server, so that nothing a page asks for is answered. */
export async function disconnect(origin: string) {
  const server = servers.get(origin)!;
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
}
export async function reconnect(origin: string) {
  const server = servers.get(origin)!;
  server.listen(Number(new URL(origin).port), "127.0.0.1");
  await once(server, "listening");
}

/** Takes requests and never answers. Returns what ends the silence. */
export function fallSilent(origin: string): () => void {
  const server = servers.get(origin)!;
  const listeners = server.listeners("request") as RequestListener[];
  server.removeAllListeners("request");
  server.on("request", () => {});
  return () => {
    server.removeAllListeners("request");
    for (const listener of listeners) server.on("request", listener);
    server.closeAllConnections();
  };
}

/** Drops the connection on requests for this path. Returns what ends that. */
export function drop(origin: string, path: string): () => void {
  const server = servers.get(origin)!;
  const [app] = server.listeners("request") as RequestListener[];
  server.removeAllListeners("request");
  server.on("request", (request, response) => {
    if (request.url === path) request.socket.destroy();
    else app(request, response);
  });
  return () => {
    server.removeAllListeners("request");
    server.on("request", app);
  };
}

/**
 * Holds back the next answer for this path once it is made. Not `page.route`,
 * which WebKit does not apply to a page with a service worker.
 */
export function holdAnswer(origin: string, path: string) {
  const server = servers.get(origin)!;
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const made = new Promise<void>((resolve) => {
    const watch: RequestListener = (request, response) => {
      if (request.url !== path) return;
      server.off("request", watch);
      const end = response.end.bind(response) as (...rest: unknown[]) => void;
      response.end = (...rest: unknown[]) => {
        resolve();
        void released.then(() => end(...rest));
        return response;
      };
    };
    server.prependListener("request", watch);
  });
  return { made, release };
}

/** Answers like a proxy whose sign-in expired. Returns where it sends people. */
export function demandSignIn(origin: string): string {
  const server = servers.get(origin)!;
  const [app] = server.listeners("request") as RequestListener[];
  const signIn = origin.replace("admin.", "sign-in.") + "/";
  server.removeAllListeners("request");
  server.on("request", (request, response) => {
    if (request.headers.host === new URL(origin).host)
      response.writeHead(302, { Location: signIn }).end();
    else if (request.headers.host === new URL(signIn).host)
      response.end("Sign in");
    else app(request, response);
  });
  return signIn;
}

export const test = base.extend<{
  owner: Page;
  guest: Page;
  singleOrigin: boolean;
  hostSuffix: string;
}>({
  singleOrigin: [false, { option: true }],
  hostSuffix: ["localhost", { option: true }],
  baseURL: async ({ singleOrigin, hostSuffix }, use) => {
    // Bind first so concurrent tests cannot race for the same loopback port.
    const server = createServer();
    const dataDirectory = await mkdtemp(join(tmpdir(), "bibliotheca-e2e-"));
    let app: Awaited<ReturnType<typeof createApplication>> | undefined;
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string")
        throw Error("Missing server port");
      const port = address.port;
      const adminOrigin = new URL(`http://admin.${hostSuffix}:${port}`);
      app = await createApplication({
        port,
        adminOrigin,
        contentOrigin: singleOrigin
          ? adminOrigin
          : new URL(`http://content.${hostSuffix}:${port}`),
        dataDirectory,
        adminPassword: password,
        mcpBearerToken: token,
        encryptionKey: randomBytes(32),
        uploadLimitBytes: 1024 * 1024,
        storageLimitBytes: 4 * 1024 * 1024,
        sessionTtlSeconds: 3600,
        shareSessionTtlSeconds: 3600,
        cookieSecure: false,
        trustProxy: false,
      });
      server.on("request", app.app);
      servers.set(adminOrigin.origin, server);
      await use(adminOrigin.origin);
    } finally {
      server.closeAllConnections();
      if (server.listening)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      await app?.close();
      await rm(dataDirectory, { recursive: true, force: true });
    }
  },
  owner: async ({ page }, use) => {
    await login(page);
    await use(page);
  },
  guest: async ({ browser }, use) => {
    const context = await browser.newContext();
    try {
      await use(await context.newPage());
    } finally {
      await context.close();
    }
  },
});

/**
 * Presses the Comment button beside a selection until its form opens: Chrome can
 * drop a click into a frame that has only just appeared.
 */
export async function pressComment(shell: FrameLocator) {
  const button = shell
    .frameLocator("#preview")
    .getByRole("button", { name: "Comment", exact: true });
  await expect(button).toBeVisible();
  await expect(async () => {
    if (await button.isVisible()) await button.click({ timeout: 1000 });
    await expect(shell.getByPlaceholder("Add an annotation")).toBeVisible({
      timeout: 2000,
    });
  }).toPass();
}

/** Selects this text in the open preview and comments on it. */
export async function annotate(owner: Page, text: string) {
  const shell = owner.frameLocator('iframe[title="Preview Field notes"]');
  await shell
    .frameLocator("#preview")
    .getByText(text)
    .evaluate((element) => {
      // A reader selects what is on screen.
      element.scrollIntoView({ block: "center" });
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
  await pressComment(shell);
  await shell.getByPlaceholder("Add an annotation").fill("Look at " + text);
  await shell.getByRole("button", { name: "Save annotation" }).click();
  await expect(shell.getByText("Look at " + text)).toBeVisible();
}

export async function login(page: Page, secret = password) {
  await page.goto("/");
  await page.getByLabel("Admin password").fill(secret);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Artifacts" })).toBeVisible();
}

interface Report {
  title: string;
  slug: string;
  name: string;
  mimeType: string;
  buffer: Buffer;
  folder: string;
}
export const report: Report = {
  title: "Field notes",
  slug: "field-notes",
  name: "notes.md",
  mimeType: "text/markdown",
  buffer: Buffer.from("# First draft"),
  folder: "",
};
export function row(page: Page, title = report.title) {
  return page
    .getByRole("row")
    .filter({ has: page.getByText(title, { exact: true }) });
}
export async function upload(page: Page, options: Partial<Report> = {}) {
  const { title, slug, name, mimeType, buffer, folder } = {
    ...report,
    ...options,
  };
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Slug").fill(slug);
  if (folder) await dialog.getByLabel("Folder").selectOption({ label: folder });
  await dialog
    .getByLabel("File", { exact: true })
    .setInputFiles({ name, mimeType, buffer });
  await dialog.getByRole("button", { name: "Publish privately" }).click();
}
export async function publish(page: Page, options: Partial<Report> = {}) {
  await upload(page, options);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const item = row(page, options.title);
  await expect(item.getByText("Private", { exact: true })).toBeVisible();
  return item;
}
export async function share(
  page: Page,
  comments = false,
  title = report.title,
) {
  await row(page, title)
    .getByRole("button", { name: "Share " + title })
    .click();
  const dialog = page.getByRole("dialog");
  if (comments) await dialog.getByLabel(/Allow unverified/).check();
  await dialog.getByRole("button", { name: "Create share link" }).click();
  const url = await dialog.locator("input[readonly]").inputValue();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(
    row(page, title).getByText("Shared", { exact: true }),
  ).toBeVisible();
  return url;
}
