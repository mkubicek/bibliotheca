import { it, expect } from "vitest";
import request from "supertest";
import {
  setupApplication,
  adminHost,
  contentHost,
  adminOrigin,
  contentOrigin,
} from "./fixtures.js";
it("uses one-time grants and a standalone sandbox shell for owner previews", async () => {
  const { application, admin, csrfToken, createHtml } =
    await setupApplication();
  const artifact = await createHtml("Owner preview", "owner-preview");
  const comment = await admin
    .post(`/api/artifacts/${artifact.id}/comments`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .send({ body: "Visible in preview sidebar" });
  expect(comment.status).toBe(201);
  const grantResponse = await admin
    .post(`/api/artifacts/${artifact.id}/preview-grant`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken);
  expect(grantResponse.status).toBe(201);
  const previewUrl = new URL(grantResponse.body.url as string);
  const previewGrant = new URLSearchParams(previewUrl.hash.slice(1)).get(
    "preview",
  );
  const exchange = await request(application.app)
    .post(`${previewUrl.pathname}/session`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({ previewGrant });
  expect(exchange.status).toBe(200);
  expect(exchange.headers["set-cookie"]).toBeTruthy();
  const ownerCookie = String(exchange.headers["set-cookie"]?.[0]).split(";")[0];
  const refreshedOwnerView = await request(application.app)
    .get(`${previewUrl.pathname}/meta`)
    .set("Host", contentHost)
    .set("Cookie", ownerCookie);
  expect(refreshedOwnerView.status).toBe(200);
  expect(exchange.body.artifact.title).toBe("Owner preview");
  expect(exchange.body.comments).toHaveLength(1);
  expect(exchange.body.comments[0].body).toBe("Visible in preview sidebar");
  expect(exchange.body.previewGrants.embedded).toBeTruthy();
  expect(exchange.body.previewGrants.direct).toBeTruthy();
  expect(exchange.body.previewGrants.annotation).toBeTruthy();

  const annotation = await request(application.app)
    .post(`${previewUrl.pathname}/owner-annotations`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({
      grant: exchange.body.previewGrants.annotation,
      body: "Owner annotation",
      annotation: {
        quote: "Run",
        prefix: "",
        suffix: " control",
      },
    });
  expect(annotation.status).toBe(201);
  expect(annotation.body.comment.annotation).toMatchObject({
    quote: "Run",
    prefix: "",
    suffix: " control",
    detached: false,
  });

  const directExchange = await request(application.app)
    .post(`${previewUrl.pathname}/session`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({ previewGrant: exchange.body.previewGrants.direct });
  expect(directExchange.status).toBe(200);
  expect(directExchange.headers["set-cookie"]).toBeTruthy();
  expect(directExchange.body.artifact.title).toBe("Owner preview");
  expect(
    directExchange.body.comments.some(
      (item: { body: string }) => item.body === "Owner annotation",
    ),
  ).toBe(true);
  expect(directExchange.body.previewGrants.embedded).toBeTruthy();

  const reusedDirect = await request(application.app)
    .post(`${previewUrl.pathname}/session`)
    .set("Host", contentHost)
    .set("Origin", contentOrigin)
    .send({ previewGrant: exchange.body.previewGrants.direct });
  expect(reusedDirect.status).toBe(404);

  const rejectedTopLevelRender = await request(application.app)
    .post(`${previewUrl.pathname}/preview-content`)
    .set("Host", contentHost)
    .set("Origin", "null")
    .set("Sec-Fetch-Dest", "document")
    .type("form")
    .send({ grant: directExchange.body.previewGrants.embedded });
  expect(rejectedTopLevelRender.status).toBe(400);
  expect(rejectedTopLevelRender.body.error.code).toBe("invalid_preview_target");

  const directFrameRender = await request(application.app)
    .post(`${previewUrl.pathname}/preview-content`)
    .set("Host", contentHost)
    .set("Origin", "null")
    .set("Sec-Fetch-Dest", "iframe")
    .type("form")
    .send({ grant: directExchange.body.previewGrants.embedded });
  expect(directFrameRender.status).toBe(200);
  expect(directFrameRender.text).toContain("Run");
  expect(directFrameRender.headers["content-security-policy"]).toContain(
    "sandbox allow-scripts",
  );
  expect(directFrameRender.headers["content-security-policy"]).not.toContain(
    "allow-modals",
  );
  expect(directFrameRender.headers["connection-allowlist"]).toBe("()");
  expect(directFrameRender.text).not.toContain(
    directExchange.body.previewGrants.embedded as string,
  );
  expect(directFrameRender.text).not.toContain(
    directExchange.body.previewGrants.annotation as string,
  );

  const render = await request(application.app)
    .post(`${previewUrl.pathname}/preview-content`)
    .set("Host", contentHost)
    .set("Origin", "null")
    .set("Sec-Fetch-Dest", "iframe")
    .type("form")
    .send({ grant: exchange.body.previewGrants.embedded });
  expect(render.status).toBe(200);
  expect(render.text).toContain("Run");
  expect(render.headers["content-security-policy"]).toContain(
    "sandbox allow-scripts",
  );
  expect(render.headers["content-security-policy"]).not.toContain(
    "allow-modals",
  );
  expect(render.text).not.toContain(
    exchange.body.previewGrants.embedded as string,
  );

  const reused = await request(application.app)
    .post(`${previewUrl.pathname}/preview-content`)
    .set("Host", contentHost)
    .set("Origin", "null")
    .set("Sec-Fetch-Dest", "iframe")
    .type("form")
    .send({ grant: exchange.body.previewGrants.embedded });
  expect(reused.status).toBe(404);

  const replacement = await admin
    .post(`/api/artifacts/${artifact.id}/replace`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .attach("file", Buffer.from("# Replaced preview"), {
      filename: "replacement.md",
      contentType: "text/markdown",
    });
  expect(replacement.status).toBe(200);
  const details = await admin
    .get(`/api/artifacts/${artifact.id}`)
    .set("Host", adminHost);
  const storedAnnotation = details.body.comments.find(
    (item: { body: string }) => item.body === "Owner annotation",
  );
  expect(storedAnnotation.annotation.detached).toBe(true);
});

it("renders Markdown without raw HTML and serves PDFs inside the sandbox", async () => {
  const { admin, csrfToken, createHtml, enableShare, exchangeShare } =
    await setupApplication();
  const markdown = await createHtml("Temporary", "temporary");
  await admin
    .post(`/api/artifacts/${markdown.id}/replace`)
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .attach(
      "file",
      Buffer.from(
        "# Heading\n<script>window.compromised=true</script>\n[external](https://example.com)",
      ),
      { filename: "safe.md", contentType: "text/markdown" },
    );
  const share = await enableShare(markdown.id, false);
  const { content, path: sharePath } = await exchangeShare(share.url);
  const rendered = await content
    .get(`${sharePath}/content`)
    .set("Host", contentHost)
    .set("Sec-Fetch-Dest", "iframe");
  expect(rendered.text).toContain("&lt;script&gt;");
  expect(rendered.text).not.toContain("<script>window.compromised");
  expect(rendered.text).not.toContain('href="https://example.com"');
  expect(rendered.headers["content-security-policy"]).toContain(
    "sandbox allow-scripts",
  );
  expect(rendered.text).toContain("bibliotheca:selection");

  const pdfUpload = await admin
    .post("/api/artifacts")
    .set("Host", adminHost)
    .set("Origin", adminOrigin)
    .set("X-CSRF-Token", csrfToken)
    .field("title", "Download only PDF")
    .field("slug", "download-only-pdf")
    .attach("file", Buffer.from("%PDF-1.4\n%%EOF\n"), {
      filename: "document.pdf",
      contentType: "application/pdf",
    });
  expect(pdfUpload.status).toBe(201);
  const pdfShare = await enableShare(pdfUpload.body.artifact.id, false);
  const pdfContent = await exchangeShare(pdfShare.url);
  const pdfResponse = await pdfContent.content
    .get(`${pdfContent.path}/content`)
    .set("Host", contentHost)
    .set("Sec-Fetch-Dest", "iframe");
  expect(pdfResponse.status).toBe(200);
  expect(pdfResponse.headers["content-type"]).toMatch(/^text\/html/);
  expect(pdfResponse.headers["content-security-policy"]).toContain(
    "sandbox allow-scripts",
  );
});

it("keeps owner downloads single-use and separate from embedded previews", async () => {
  const { application, createHtml } = await setupApplication();
  const file = await createHtml("Plan", "plan", "<p>Draft</p>");
  const url = new URL(application.sharing.createPreviewGrant(file.id).url);
  const client = request(application.app);
  const headers = { Host: contentHost, Origin: contentOrigin };
  const { body } = await client
    .post(url.pathname + "/session")
    .set(headers)
    .send({
      previewGrant: new URLSearchParams(url.hash.slice(1)).get("preview"),
    })
    .expect(200);
  const download = (grant: string) =>
    client
      .post(url.pathname + "/preview-download")
      .set(headers)
      .type("form")
      .send({ grant });
  await download(body.previewGrants.embedded).expect(404);
  await download(body.previewGrants.download)
    .expect(200)
    .expect("Content-Disposition", /attachment/)
    .expect("Content-Security-Policy", /sandbox/)
    .expect("<p>Draft</p>");
  await download(body.previewGrants.download).expect(404);
});

it("withdraws guest download access immediately after artifact deletion", async () => {
  const { createHtml, enableShare, exchangeShare, admin, csrfToken } =
    await setupApplication();
  const file = await createHtml("Notes", "notes", "<p>Notes</p>");
  const { content, path } = await exchangeShare(
    (await enableShare(file.id, false)).url,
  );
  const download = () =>
    content.get(path + "/download").set("Host", contentHost);
  await download()
    .expect(200)
    .expect("Cache-Control", /no-store/)
    .expect("Content-Disposition", /attachment/)
    .expect("<p>Notes</p>");
  await admin
    .delete("/api/artifacts/" + file.id)
    .set({ Host: adminHost, Origin: adminOrigin, "X-CSRF-Token": csrfToken })
    .expect(204);
  await download().expect(404);
  await admin
    .get("/api/artifacts/" + file.id)
    .set("Host", adminHost)
    .expect(404);
});

it("requires a one-time grant for HTTP owner forms without Fetch Metadata", async () => {
  const { application, createHtml } = await setupApplication();
  const file = await createHtml();
  const url = new URL(application.sharing.createPreviewGrant(file.id).url);
  const token = new URLSearchParams(url.hash.slice(1)).get("preview")!;
  const { embeddedGrant: grant } = application.sharing.exchangePreviewGrant(
    file.slug,
    token,
  );
  const submit = () =>
    request(application.app)
      .post(url.pathname + "/preview-content")
      .set("Host", contentHost)
      .set("Origin", "null");
  await submit().send({ grant }).expect(400);
  await submit()
    .set("Origin", "http://unrelated.test")
    .type("form")
    .send({ grant })
    .expect(400);
  await submit()
    .set("Sec-Fetch-Dest", "document")
    .type("form")
    .send({ grant })
    .expect(400);
  await submit()
    .type("form")
    .send({ grant })
    .expect(200)
    .expect("Content-Security-Policy", /sandbox allow-scripts/);
  await submit().type("form").send({ grant }).expect(404);
});

it("binds HTTP previews to the session and honors share revocation", async () => {
  const { application, createHtml, enableShare, exchangeShare } =
    await setupApplication();
  const file = await createHtml();
  const share = await enableShare(file.id, false);
  const { content, path, csrfToken } = await exchangeShare(share.url);
  const other = await exchangeShare(share.url);
  const render = (token: string) =>
    content
      .post(path + "/preview-content")
      .set("Host", contentHost)
      .set("Origin", "null")
      .type("form")
      .send({ csrfToken: token });
  await content
    .get(path + "/content")
    .set("Host", contentHost)
    .expect(302)
    .expect("Location", path);
  await render(other.csrfToken).expect(403);
  await render(csrfToken)
    .expect(200)
    .expect("Content-Security-Policy", /sandbox allow-scripts/);
  application.sharing.revokeShare(file.id);
  await render(csrfToken).expect(404);
});
