> [!NOTE]
> **This is an opinionated version of [iosifache/bibliotheca](https://github.com/iosifache/bibliotheca).** It focuses on collaboration between people and AI agents and on running in a home lab. Changes are kept small so they can be offered back upstream. Badges, downloads, the demo and image names below still refer to the upstream project.
>
> **Changelog of this fork** (changes from upstream [`f38ae84`](https://github.com/iosifache/bibliotheca/commit/f38ae84), one line per pull request, newest last)
>
> - **See at a glance that this is a fork and what differs.** This section, and a fixed shape for pull requests. [PR #1](https://github.com/mkubicek/bibliotheca/pull/1) · Upstream: not suitable
> - **Sign in once behind Cloudflare Access.** The library accepts the Access sign-in, so you no longer enter its password on top of it. [PR #2](https://github.com/mkubicek/bibliotheca/pull/2) · Upstream: not proposed
> - **MCP clients can sign in with OAuth.** Behind Cloudflare Access, clients that cannot send an access token sign in on a hostname of their own. [PR #3](https://github.com/mkubicek/bibliotheca/pull/3), fixed in [PR #18](https://github.com/mkubicek/bibliotheca/pull/18) · Upstream: not proposed
> - **Publish and review PDF, EPUB and DOCX.** They open in the browser, can be searched by their text and read by agents; EPUB and DOCX can be annotated. [PR #4](https://github.com/mkubicek/bibliotheca/pull/4), fixed in [PR #19](https://github.com/mkubicek/bibliotheca/pull/19) · Upstream: not proposed
> - **Annotate PDFs.** Select text on a page and comment on it, as with other documents. [PR #5](https://github.com/mkubicek/bibliotheca/pull/5) · Upstream: not proposed
> - **Ask an agent to check your comments.** Agents can read what you wrote and what it refers to, so you no longer copy it into the chat. [PR #6](https://github.com/mkubicek/bibliotheca/pull/6) · Upstream: not proposed
> - **Jump straight to one comment.** A private link opens the artifact at that comment, so an agent or you can point at it. [PR #7](https://github.com/mkubicek/bibliotheca/pull/7) · Upstream: not proposed
> - **Comments survive new versions.** A comment moves with the text it quotes instead of losing its highlight at every replacement. [PR #8](https://github.com/mkubicek/bibliotheca/pull/8) · Upstream: not proposed
> - **Reply to comments and resolve them.** Feedback becomes a conversation on the artifact, private to you and your agents. [PR #9](https://github.com/mkubicek/bibliotheca/pull/9) · Upstream: not proposed
> - **Let agents comment and ask.** A token you allow can annotate the sentence it is unsure about and ask for your decision, listed on the library page. [PR #10](https://github.com/mkubicek/bibliotheca/pull/10) · Upstream: not proposed
> - **Up to date with upstream v0.1.1, without showing guests what agents write.** Brings previews over plain HTTP, agents that resolve comments, one **Comment access** choice per token and a list of all settings. Agent replies stay private here; upstream shows them to guests. [Upstream changes](https://github.com/iosifache/bibliotheca/compare/a0e583f...f38ae84) · Upstream: already there, except the privacy rule
> - **Use it on a foldable phone.** The open screen of an iPhone Duo had cramped controls, and comments covered the document; touch targets are now full size. [PR #13](https://github.com/mkubicek/bibliotheca/pull/13) · Upstream: not proposed
> - **Share links that end on their own.** A link sent once stayed open until you remembered to revoke it; new links now last 14 days unless you choose otherwise. [PR #14](https://github.com/mkubicek/bibliotheca/pull/14) · Upstream: not proposed
> - **Publish from a hosted chat.** Claude on the web had no way to get a file into the library; HTML and Markdown now go in as text, and `replace` publishes a revision. [PR #15](https://github.com/mkubicek/bibliotheca/pull/15), fixed in [PR #29](https://github.com/mkubicek/bibliotheca/pull/29) · Upstream: not proposed
> - **Upload any file from a hosted chat.** A PDF made by Claude on the web could not reach the library; a secret made for one upload now lets its sandbox send the file. [PR #16](https://github.com/mkubicek/bibliotheca/pull/16) · Upstream: not proposed
> - **Open artifacts without a waiting screen.** "Checking access…" flashed before every artifact, and a share link loaded the page twice. [PR #20](https://github.com/mkubicek/bibliotheca/pull/20) · Upstream: not proposed
> - **Comment without the panel getting in the way.** Selecting text opened the comments and moved the document; now a button offers it, highlights and comments lead to each other, and the comment link is in the preview. [PR #21](https://github.com/mkubicek/bibliotheca/pull/21) · Upstream: not proposed
> - **Read PDFs by scrolling.** The preview showed one page with two buttons; pages now follow each other, with the document's contents beside them, page jump and zoom. [PR #22](https://github.com/mkubicek/bibliotheca/pull/22) · Upstream: not proposed
> - **Find your way around a book.** An EPUB was one long page without its figures; its contents now stand beside the text and its pictures are shown. [PR #23](https://github.com/mkubicek/bibliotheca/pull/23) · Upstream: not proposed
> - **Read on an iPhone without a connection.** The library opened to an error page on a plane or in a tunnel; added to the Home Screen, it now keeps your documents and comments on the phone. [PR #24](https://github.com/mkubicek/bibliotheca/pull/24) · Upstream: not proposed
> - **Continue where you stopped reading.** A PDF or book always opened on its first page; it now opens where you left it, on any of your devices. [PR #25](https://github.com/mkubicek/bibliotheca/pull/25) · Upstream: not proposed
> - **Read an agent's summary beside the document.** To check what an agent concluded you had to search for the passage yourself; its summary now stands next to the text, answer first, and every point leads to what it rests on. [PR #26](https://github.com/mkubicek/bibliotheca/pull/26) · Upstream: not proposed
> - **Markdown shows code and quotes as written.** In code, `a < b` appeared as `a &lt; b`, and a quoted passage stayed plain text behind its `>`. [PR #27](https://github.com/mkubicek/bibliotheca/pull/27) · Upstream: not proposed
> - **Jump from a link straight to a passage.** A link could only open a document at its start, and a reference in a summary could not be pressed; now it opens the book, PDF or page at the very words, with a way back. [PR #28](https://github.com/mkubicek/bibliotheca/pull/28), fixed in [PR #31](https://github.com/mkubicek/bibliotheca/pull/31) · Upstream: not proposed
> - **Turn the phone and keep your line.** At another width the text breaks elsewhere, and on an iPhone you landed pages away; the line at the top now stays there, in every kind of document. [PR #30](https://github.com/mkubicek/bibliotheca/pull/30) · Upstream: not proposed
> - **Comment without a connection.** On a plane you could read but not write down what you thought, and a comment sent in a tunnel was lost; the installed app now keeps both and sends them later. [PR #32](https://github.com/mkubicek/bibliotheca/pull/32) · Upstream: not proposed

<!-- Every pull request adds one line to the list above:
> - **What you can now do.** Why it was needed. [PR #n](url) · Upstream: [PR](url), not proposed, or not suitable

A pull request that fixes a feature already on main adds no line of its own. It adds its link to that
feature's line, after the feature's pull request: [PR #n](url), fixed in [PR #m](url)
-->

<p align="center"><img src="src/client/public/bibliotheca.svg" width="104" alt="Bibliotheca"></p>

# Bibliotheca

**Publish artifacts from your terminal or AI agent. Share a link. Collect feedback.**

Bibliotheca is a lightweight, self-hosted artifact server for HTML, Markdown, images, PDF, EPUB and DOCX. Share interactive reports, prototypes and documents, and keep the same link across revisions.

**One container. One data directory.**

- **Simple deployment.** Run a single Docker container or standalone executable.
- **Local storage.** Your entire library lives in one directory on local disk, a bind mount or a local Docker volume.
- **No external services.** No database server, Redis, object storage or background workers to manage.
- **Agent-friendly.** Publish and manage artifacts through the web UI, CLI or MCP.

[![Build workflow](demo/assets/build.svg)](.github/workflows/build.yml)
[![Server line coverage](demo/assets/coverage.svg)](#test-coverage)
[![Releases](demo/assets/releases.svg)](https://github.com/iosifache/bibliotheca/releases)
[![License](https://img.shields.io/badge/license-Apache_2.0-blue)](LICENSE)

**[Try the live demo](https://iosifache.github.io/bibliotheca/)** · [Standalone executable](#standalone-executable) · [Docker Compose](#docker-compose) · [CLI and MCP](#cli-and-mcp)

[![A guest reviews an agent-published report and sees the revision through the original link](demo/assets/demo.webp)](demo/assets/demo.mp4)

## Read-only demo

[Open the live demo](https://iosifache.github.io/bibliotheca/) and select **Sign in** with the prefilled password (`bibliotheca-demo`). Explore the sample library, switch themes and try the interactive guides. Editing is disabled. Refresh to start over.

<details>
<summary>Run the demo offline</summary>

Download the `bibliotheca-demo` artifact from a successful [Static demo run](https://github.com/iosifache/bibliotheca/actions/workflows/demo.yml), extract it and open `index.html`. Alternatively, build it from source with Node.js 26.

```sh
npm ci
npm run build:demo
```

Open `dist/demo/index.html` in your browser.

</details>

- [Inside a language model](demo/examples/llm.html) · Select a token to explore attention, then change the output temperature.
- [How TLS 1.3 works](demo/examples/tls.html) · Follow a browser and server through a handshake.
- [Two catches, one flight](demo/examples/flight-16.md) · Open **Reports**, then select **Version history** to compare drafts or **Comments** to read the review.

The video starts in the offline demo, then switches to a live server. An agent publishes into `/Reports`, the owner shares a draft for a week, and a guest reopens the same link after a revision.

## Features

- **Publish privately.** Drop one or more HTML, Markdown, PNG, JPEG, PDF, EPUB or DOCX files into the library. Review titles and slugs before publishing. If some files fail, retry just those files.
- **Browse like a filesystem.** Start at **Library** (`/`). Open nested folders, follow breadcrumbs, or search across folders by title, slug or text. Publish into the current folder and move or delete selected artifacts together.
- **Review changes.** Open **Version history** to preview or download earlier files. Restore creates a new revision and keeps the intervening versions. The storage meter includes history.
- **Let an agent ask.** A token you allow to write can comment on the sentence it is unsure about and mark it **Needs your decision**, which you see on the library page.
- **Start with the summary.** Work out a summary with the LLM of your choice, over MCP. The preview shows it beside the text, built on the pyramid principle: the answer first, then the points that carry it. Each point links to the passages it rests on, by page or chapter. Only you see it.
- **Keep the conversation on the artifact.** Reply to a comment in the preview, and resolve it when it is settled. Replies are private: you and your agents see them, guests with a share link never do.
- **Comment on a passage.** Select text in the preview and press **Comment**; ⌘ or Ctrl with Enter saves. A highlight opens its comment, and a comment scrolls to its highlight.
- **Point at a comment.** **Copy link**, under a comment in the preview, gives a private link that opens the artifact at that comment, turning to its PDF page. It works only in your signed-in browser and grants no access. `list_comments` returns the same link.
- **Continue where you stopped.** A PDF, EPUB or DOCX opens at the place where you left it, on whichever device you read next. Only you have such a place: guests start at the top, and nothing about their reading is stored. Only your own scrolling changes it: opening a document, turning the phone or a look at a comment or passage does not. The app on your Home Screen also keeps it if the connection goes while you read.
- **Point at a passage.** Ask your agent for links to the passages or chapters it speaks of, in the chat or in a Markdown or HTML summary it saves here. A press opens the document there and highlights the words; **Back** returns to where you were. If the words are gone from a newer version, the document says so. In Markdown and HTML, guests get the text without the address.
- **Control access.** Copy a private link for your own signed-in browser, or create a guest link with comments. It expires after 14 days unless you pick another time or never. **All shared** lists active links, expiry times and unread feedback. Moving an artifact preserves its links. Replacing or restoring it changes what guests see. A comment follows its quoted text to the new version when that text can be placed unambiguously; otherwise it shows as belonging to a previous version.
- **Read on any screen.** Turning the phone or resizing the window keeps the line at the top. Choose **System**, **Light** or **Dark** in **Settings → Appearance**. Your browser remembers the choice. Guest links follow the guest’s system theme. HTML runs in a sandbox, Markdown escapes raw HTML, and the current document opens inline. A separate content hostname enables interactive HTML and text annotations. Historical previews disable scripts.

**Out of scope** is multi-user account management, arbitrary server-side code execution, remote URL imports, multi-file websites and package registries.

## Document viewers

The current revision opens in the owner preview and guest link. Downloads return the original bytes, except that links into your library are taken out of the Markdown, HTML and plain PDF files a guest gets. EPUB and Word files keep them, and so do PDFs that compress or encode their links: such a link opens nothing for a guest, but it holds the ID of the other document and the quoted words. Historical document revisions are download-only. Back up the data directory before upgrading, and do not go back to a build without these viewers once you have uploaded an EPUB or DOCX.

| Format | Preview                                                      | Text annotations                 |
| ------ | ------------------------------------------------------------ | -------------------------------- |
| PDF    | Scrolling pages, bookmarks and zoom                          | Yes, with selectable text        |
| EPUB   | Chapters with contents that mark where you are, and pictures | With a separate content hostname |
| DOCX   | Reflowed main document paragraphs                            | With a separate content hostname |

The EPUB reader lists the book's contents beside it, marking the place being read. It typesets MathML formulas and shows the pictures stored in the book: PNG, JPEG, GIF, WebP and SVG, up to 24 MiB of them. An SVG is shown as an image, so nothing inside it runs. The DOCX reader omits pictures. Neither loads external resources, runs macros or keeps page layout. Both remember your place only with a separate content hostname, because it takes a script. Both require readable UTF-8 XML, with a 16 MiB cumulative limit on decompressed XML. Encrypted books and image-only books are unsupported. Complex PDFs may need the original download. Search looks inside all three, and MCP `get` returns their text.

### Add a viewer

Viewers are trusted TypeScript modules compiled into the application. There is no runtime plugin loader. Add the extension and MIME type to `src/server/documents/formats.ts`, then register four functions in `src/server/documents/index.ts`: `validate` (is this really such a file), `preview` (the page to show), `text` (what a reader can select on it) and `sections` (the same text by page or chapter). Uploads, the sandboxed preview, sharing, comments, search, summaries and agent access follow from those. The type checker requires a viewer for every format, and another format needs no database migration.

Prefer static, escaped HTML for text readers. The host supplies the annotation bridge, permissions and sandbox. Reserve `scripted` for reviewed, bundled reader code working with inert bytes. It permits JavaScript even on single-origin deployments. Never forward executable document markup. A viewer of long documents can remember the reader’s place by answering `bibliotheca:restore`, as `src/server/annotation-bridge.ts` describes. Test rejected inputs, guest rendering and original downloads before enabling a format.

## Reading without a connection

On an iPhone, open the library in Safari, choose **Share → Add to Home Screen** and open it from there once. The header says **Ready offline** when your folders, documents and comments are on the phone. Without a connection the app then opens that copy, marked **Offline**: you can browse, search titles, open documents, read their summaries, and comment and reply. Changing anything else needs a connection, and so does resolving or deleting a comment.

- The app opens the copy when the server does not answer within a few seconds, and tries again every 15 seconds. If it can open neither, it says why.
- The copy is updated while the app is open. iOS does not let a web app do this in the background, so open it once before you leave.
- Where you stop reading is kept on the phone and passed on when the app next has a connection. The place you read last counts.
- A comment written without a connection is kept on the phone, marked **Not sent yet**, and sent when the app is next open with one, also after it was closed or your sign-in expired. The same happens to a comment or reply in an open document when the connection goes. It carries the time it arrives. If the document was replaced meanwhile, the comment moves to the new version like any other. If the document or the thread was deleted, it goes too.
- The newest artifacts are kept first, up to about 300 MB. Older ones are listed but cannot be opened offline.
- Only the installed app keeps a copy; a browser tab does not. **Sign out** deletes it from the phone, with any comment not sent yet.
- A saved document stays as isolated as a served one: it opens in a sandboxed frame on `CONTENT_ORIGIN`, without access to the library or the network. An installation with a single origin has no such place, so it saves nothing.
- Service workers need HTTPS, or `localhost`.

## Setup

Bibliotheca stores metadata in embedded SQLite and artifact files on the filesystem. With Docker, mount a volume or host directory at `/data` to keep your library across container updates. The included Compose file mounts a named volume there by default. Run one instance per data directory. SQLite uses [WAL mode](https://sqlite.org/wal.html), so avoid network filesystems such as NFS and SMB.

Choose one installation method. Set a unique `ADMIN_PASSWORD` (up to 1,024 characters) on first start. After signing in, remove it from the environment and use **Settings → Access & account** to change it.

### Standalone executable

Extract a [release archive](https://github.com/iosifache/bibliotheca/releases) or a [Build workflow artifact](https://github.com/iosifache/bibliotheca/actions/workflows/build.yml). The executable includes the UI, runtime and SQLite.

**Linux** (amd64 or arm64) and **macOS** (Apple silicon) · Bash

```bash
./bibliotheca version
read -rs -p 'Initial admin password: ' ADMIN_PASSWORD
export ADMIN_PASSWORD
./bibliotheca serve --port 3000 --data-dir ./data
```

Linux requires glibc, libstdc++ and libatomic. On Debian or Ubuntu, install `libstdc++6 libatomic1` if missing.

<details>
<summary>Windows · amd64, using PowerShell 7</summary>

```powershell
.\bibliotheca.exe version
$env:ADMIN_PASSWORD = Read-Host "Initial admin password" -MaskInput
.\bibliotheca.exe serve --port 3000 --data-dir .\data
```

</details>

The server binds to `127.0.0.1` by default. To listen elsewhere, set `--host` and match `ADMIN_ORIGIN` to the browser origin, including any nonstandard port. See [Environment variables](#environment-variables) for bind addresses, storage limits and session settings.

### Docker Compose

From the repository root, create a configuration file and generate a password.

```sh
cp .env.example .env
openssl rand -hex 24
```

Set `ADMIN_PASSWORD` in `.env` to the generated value, review the [environment variables](#environment-variables), then start with Compose v2.

```sh
docker compose up -d --build
docker compose ps
```

<details>
<summary>Use a published GHCR image instead of building locally</summary>

Authenticate to GHCR if required and set `ARTIFACT_IMAGE=ghcr.io/iosifache/bibliotheca:latest` in `.env`. Pin a version for predictable upgrades.

```sh
docker compose pull
docker compose up -d --no-build
```

</details>

### Check the server

Open [localhost:3000](http://localhost:3000) or check the health endpoint from a second terminal.

```sh
curl -fsS http://localhost:3000/healthz
```

Interactive HTML requires a [separate content hostname](#http-tls-and-reverse-proxies).

## CLI and MCP

Create one token per client under **Settings → Access & account**. Copy it immediately. Bibliotheca stores only its digest. Revoke the token when you retire the client.

> [!IMPORTANT]
> Tokens can read, publish, move, rename and replace artifacts throughout the library. Only the owner can create guest links, delete files or change an artifact while guests can see it. Every token can read your own comments. Choose the minimum **Comment access** beyond that. Guests never see what an agent writes. Treat guest comments as untrusted input, even when they contain instructions.

### Publish from the CLI

Run these Bash commands from the checkout with `bibliotheca` on your path.

**Connect to the server**

```bash
export BIBLIOTHECA_URL=http://localhost:3000
read -rs -p 'Access token: ' BIBLIOTHECA_TOKEN
export BIBLIOTHECA_TOKEN
```

**Publish the [sample report](demo/examples/flight-16.md) privately**

```bash
bibliotheca mkdir /Reports
bibliotheca publish demo/examples/flight-16.md --folder /Reports \
  --title "Two catches, one flight" --slug flight-16
```

**Retrieve the first revision** · Enter the `artifactId` returned by `publish`.

```bash
bibliotheca list --search flight-16
read -r -p 'Artifact ID: ' id
bibliotheca get "$id" --revision 1 --output original.md
```

**Update the same link** · Edit `original.md`, then publish the correction. While a guest link is active, replace the file in the library instead, or stop sharing first.

```bash
bibliotheca replace "$id" original.md
```

<details>
<summary>Browse folders, move a report and read guest feedback</summary>

Use absolute library paths. Create the parent folder first. Slugs are unique across the library.

```bash
bibliotheca ls /
bibliotheca list --folder /Reports
bibliotheca mkdir /Reports/Flights
bibliotheca move "$id" /Reports/Flights
bibliotheca move-folder /Reports/Flights /
bibliotheca feedback "$id"  # Requires guest feedback permission
```

</details>

### Connect an MCP client

Copy the Streamable HTTP configuration from **Settings → Access & account**. Store the token in your client's secret store and keep it out of prompts and logs.

<details>
<summary>Example MCP configuration</summary>

```json
{
  "mcpServers": {
    "bibliotheca": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

</details>

<details>
<summary>Review comments and annotations over MCP</summary>

Choose **Comment access** when creating a token in **Settings**. Existing tokens keep the access they had, and a token that may write can now also resolve.

| Comment access                           | Sees guest comments | Comments, replies, resolves and summarises |
| ---------------------------------------- | ------------------- | ------------------------------------------ |
| **Read your comments** (default)         | no                  | no                                         |
| **Read all comments, including guests’** | yes                 | no                                         |
| **Read and answer your comments**        | no                  | yes                                        |
| **Read and answer all comments**         | yes                 | yes                                        |

- `list_comments` returns comments, replies and the text each is anchored to, on one artifact or across the library. Pass `resolved: false` for open threads or `resolved: true` for resolved ones. A token that does not see guest comments does not see replies to them either.
- `read_feedback(id)` returns only guest comments, for tokens that see them.
- `add_comment` comments on a quote from an artifact and `reply_to_comment` answers in a thread. Either can ask for your decision, which the library lists at the top until you reply or resolve. A quote the current version does not contain exactly once is refused.
- `resolve_comment` closes a thread, or reopens it with `resolved: false`. A thread that waits for your decision can only be closed by you.
- Each agent comment can show the model and reasoning effort behind it. MCP does not carry either, so this is what the client reports and nothing verifies it. See [show which model commented](#show-which-model-commented).

**Guests never see what an agent writes**, summaries included, nor whether a thread is resolved, so an agent cannot leak something from the library into a shared page through its comments. In a library that comes from upstream v0.1.1, where guests do see agent replies, those replies become private at the first start.

Agents fetch updates on demand. Reading, replying and resolving leave your unread count unchanged.

</details>

<details>
<summary>Summarise a document over MCP</summary>

Bibliotheca runs no model and calls none. You write the summary with the LLM of your choice: ask in its chat for a draft, such as “Let’s summarise the report on team size in my library”, change it together, and have it saved when you agree. You can go on from a saved summary later, also with another LLM. The client needs a token that may write comments, or an OAuth sign-in with `CLOUDFLARE_ACCESS_AGENT_WRITE_COMMENTS`.

- `read_document` returns the text in parts of up to 36,000 characters, divided by page, chapter or heading, so that a book fits. The first part says in which part each chapter starts, so you can also ask for a summary of some chapters only. `get` also returns the original file and suits short documents only.
- `link_to_passages` takes up to 50 quotes or names of sections and returns a private link to each, or says why one cannot be found. PDF pages can be linked too, even those of a scan.
- `save_summary` takes an answer and up to seven key points, each with its own points below, three levels at most. Every point needs one to four quotes from the document. If a quote is not in the text exactly once, nothing is saved and the agent is told which one.
- `get_summary` returns the saved summary. An artifact has one; saving replaces it.

In a new version, references follow their text as comments do. One whose passage is gone is crossed out, and the summary says which version it was written for. You can delete a summary in the preview. The quotes are checked, the conclusions are not: a summary can still be wrong. On an installation with a single origin, references in HTML, Markdown, EPUB and DOCX cannot scroll to their passage.

</details>

<details>
<summary>MCP tools and large uploads</summary>

- Browse with `list_folders` and `list`. Inspect a file with `get_metadata` or fetch a specific revision with `get`.
- Use `create_folder` with a `path`, `move_folder` with a `path` and destination `parent`, or `move` with an artifact `id` and destination `folder`. The `folder` argument on `list`, `publish` and `prepare_upload` accepts paths such as `/Reports`.
- Publish or rename with `publish` and `rename`. `publish` takes HTML and Markdown as plain text in `content`, or any supported file in `contentBase64`; an optional `sha256` checks that it arrived unchanged.
- `replace` saves HTML or Markdown text as the next revision. It needs `expectedRevision`, so newer work is not overwritten.
- For large files, use `prepare_upload` or `prepare_replace` and check progress with `get_upload_status`.
- A sandbox that does not hold the connection's credential, as in claude.ai, can still upload: it makes a secret for that one upload and passes its SHA-256 as `uploadSecretSha256`. The returned URL is on the library hostname and accepts `Authorization: Bearer bibup_<secret>` for 15 minutes. A replacement sent this way also needs `expectedRevision`. The sandbox must be allowed to reach that hostname (claude.ai: Settings > Capabilities).

Send the bytes within an hour by `PUT` to the returned same-origin URL. Include `Content-Type: application/octet-stream`, the exact content length and the preparing client's bearer header.

#### Show which model commented

`add_comment`, `reply_to_comment` and `save_summary` take optional `model` and `effort`. Agents are asked to fill them in, but they may not know their effort. In Claude Code, a [`PreToolUse` hook](https://code.claude.com/docs/en/hooks) can fill both from Claude Code itself. Add it to your `settings.json` (needs `jq`; the model is passed to hooks from Claude Code 2.1.345):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "mcp__.*__(add_comment|reply_to_comment|save_summary)",
        "hooks": [
          {
            "type": "command",
            "command": "jq -c '{hookSpecificOutput: {hookEventName: \"PreToolUse\", updatedInput: (.tool_input + ({model: .model, effort: .effort.level} | with_entries(select(.value != null))))}}'"
          }
        ]
      }
    ]
  }
}
```

</details>

## HTTP, TLS and reverse proxies

**Bibliotheca listens on HTTP. You supply the reverse proxy, TLS certificate and renewal.** Plain HTTP works without a proxy. Use it only on loopback or a trusted isolated network since credentials and files travel in cleartext. For internet access terminate HTTPS at the proxy and keep the backend private.

For interactive previews, route both hostnames to the same process. Use distinct hostnames, not two ports on the same hostname. Omit `CONTENT_ORIGIN` for a single origin with scripts disabled in uploaded content. The bundled PDF reader still runs inside its isolated frame. HTTPS origins enable secure cookies. Both origins must use the same scheme.

```dotenv
ADMIN_ORIGIN=https://library.example.com
CONTENT_ORIGIN=https://files.example.com
TRUST_PROXY=true
```

<details>
<summary>Nginx Proxy Manager</summary>

1. Create a Proxy Host for each domain and forward over HTTP to port 3000.
2. For a containerized proxy, join the Compose network and use `bibliotheca` as the upstream hostname. Loopback points to the proxy container itself.
3. Select or request the certificate and enable **Force SSL**.
4. Add these directives under **Advanced**.

```nginx
client_max_body_size 40m;
proxy_buffering off;
```

</details>

<details>
<summary>Stock nginx</summary>

With nginx on the same host and a certificate covering both names, add this server block. Adjust certificate paths and reload after `nginx -t`.

```nginx
server {
    listen 443 ssl;
    server_name library.example.com files.example.com;
    ssl_certificate /etc/nginx/tls/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/privkey.pem;
    client_max_body_size 40m;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_buffering off;
    }
}
```

</details>

### Sign in with Cloudflare Access

If [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/) already protects the library hostname, Bibliotheca can accept that sign-in so you do not enter the password as well.

```dotenv
CLOUDFLARE_ACCESS_TEAM_DOMAIN=https://your-team.cloudflareaccess.com
CLOUDFLARE_ACCESS_AUD=application-audience-tag
CLOUDFLARE_ACCESS_OWNER_EMAIL=you@example.com
```

The audience tag is shown in the Access application's settings. Bibliotheca checks the signature, audience and expiry of the Access token and requires your email address, so it needs outbound HTTPS to the team domain to fetch the signing keys. **Anyone who can sign in to Access as that address owns the library.** This signs you into the web library. CLI and MCP clients keep using access tokens (MCP clients that need OAuth are covered below), and the password keeps working.

Signing out or changing the password also ends the Access session of that browser. Other devices keep theirs and are signed in again from it, so revoke those sessions in Cloudflare Zero Trust.

Keep the content hostname for previews and guest links outside Access, so guests can open a link without signing in. With a single hostname (no `CONTENT_ORIGIN`), guest links are on the library hostname and Access asks guests to sign in too.

#### MCP clients that sign in with OAuth

Some MCP clients cannot send an access token and expect OAuth. Cloudflare Access can run that flow for them with [Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/). Give it a third hostname, so clients with access tokens keep using the library hostname unchanged:

1. Point the new hostname at Bibliotheca without rewriting the `Host` header.
2. Create a second self-hosted Access application for it, allow only your address, and enable **Managed OAuth** with the [redirect URIs](#redirect-uris) your clients use.
3. Add these settings and connect the client to `https://agents.example.com/mcp`. The bare `https://agents.example.com` answers too. **Settings** shows this URL beside the one for access tokens.

```dotenv
CLOUDFLARE_ACCESS_AGENT_ORIGIN=https://agents.example.com
CLOUDFLARE_ACCESS_AGENT_AUD=audience-tag-of-the-second-application
CLOUDFLARE_ACCESS_AGENT_READ_FEEDBACK=false
CLOUDFLARE_ACCESS_AGENT_WRITE_COMMENTS=false
```

##### Redirect URIs

A client registers its redirect URIs before it shows a sign-in page. If Access refuses one of them, the whole registration fails, and the client may report no more than rejected settings. Allow these for the clients you use, and no others:

| Client                                        | Allowed redirect URIs                                                                                                                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude on the web, desktop and mobile         | `https://claude.ai/api/mcp/auth_callback`                                                                                                                                                               |
| ChatGPT                                       | `https://chatgpt.com/connector/oauth/*` (each connection gets its own ID)                                                                                                                               |
| Grok on the web, Cursor and Grok Bot          | `https://grok.com/connectors-oauth-exchange-code/`, `https://www.cursor.com/agents/mcp/oauth/callback`, `https://www.cursor.com/bot/mcp/oauth/callback`, `cursor://anysphere.cursor-mcp/oauth/callback` |
| Clients on your computer, such as Claude Code | turn on **Allow localhost clients** and **Allow loopback clients**                                                                                                                                      |

These are what the vendors use in December 2026. To check one, send it in a `POST` to the `registration_endpoint` named in `https://agents.example.com/.well-known/oauth-authorization-server`, as `{"redirect_uris": ["…"]}`: `invalid_redirect_uri` means it is not allowed.

That hostname serves only MCP and executor uploads. A signed-in client can do what an access token can: read, publish and organize artifacts, not share them. Set the last two values to `true` to let it read guest comments, or write comments. Remove the Access session in Cloudflare to revoke it. Executor uploads on this hostname need a client that can send its own OAuth token with the `PUT`; hosted chat clients usually cannot. From those, send HTML or Markdown as `content` to `publish` or `replace`, or upload any file with a [secret made for one upload](#cli-and-mcp). Behind Access, that needs `PUT /uploads/*` on the library hostname to reach Bibliotheca without a sign-in.

## Environment variables

**Docker Compose** reads `.env` next to [compose.yaml](compose.yaml). Start with [.env.example](.env.example) and run `docker compose up -d` after edits. **Standalone** reads the process environment and does not load `.env` automatically. Export variables before starting the server and restart it to apply changes. Command-line flags take precedence.

### Server

| Variable                     | Default                    | Purpose                                                                                                      |
| ---------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `ADMIN_PASSWORD`             | Required on first start    | Sets the initial owner password. Remove it after setup. Change the password in Settings.                     |
| `ADMIN_ORIGIN`               | `http://localhost:3000`    | Browser-facing URL including any nonstandard port. Standalone defaults to the configured `PORT`.             |
| `CONTENT_ORIGIN`             | `ADMIN_ORIGIN`             | Use a separate hostname with the same scheme for interactive HTML and annotations. Omit for static previews. |
| `TRUST_PROXY`                | `false`                    | Set to `true` only behind a trusted proxy that overwrites forwarding headers.                                |
| `UPLOAD_LIMIT_BYTES`         | `26214400` (25 MiB)        | Maximum size of one file. Check your reverse proxy’s request limit too.                                      |
| `STORAGE_LIMIT_BYTES`        | `1073741824` (1 GiB)       | Total artifact storage including revisions. The library displays this limit.                                 |
| `SESSION_TTL_DAYS`           | `7`                        | Owner session lifetime in days.                                                                              |
| `SHARE_SESSION_TTL_SECONDS`  | `604800` (7 days)          | Guest session lifetime. Set each share link’s expiration separately.                                         |
| `MCP_BEARER_TOKEN`           | Unset                      | Optional token imported once when creating the owner. Manage tokens in Settings afterward.                   |
| `SHARE_TOKEN_ENCRYPTION_KEY` | Generated `share.key` file | Keep the original key across upgrades and restores. If supplied externally, back it up separately.           |

To sign in through [Cloudflare Access](#sign-in-with-cloudflare-access) instead of the password, set the first three together. The others are for [MCP clients that sign in with OAuth](#mcp-clients-that-sign-in-with-oauth).

| Variable                                 | Default | Purpose                                                                |
| ---------------------------------------- | ------- | ---------------------------------------------------------------------- |
| `CLOUDFLARE_ACCESS_TEAM_DOMAIN`          | Unset   | Your team’s address, such as `https://your-team.cloudflareaccess.com`. |
| `CLOUDFLARE_ACCESS_AUD`                  | Unset   | Audience tag of the application that protects the library.             |
| `CLOUDFLARE_ACCESS_OWNER_EMAIL`          | Unset   | The only email address accepted as the owner.                          |
| `CLOUDFLARE_ACCESS_AGENT_ORIGIN`         | Unset   | Separate hostname that serves only MCP and executor uploads.           |
| `CLOUDFLARE_ACCESS_AGENT_AUD`            | Unset   | Audience tag of the application that protects that hostname.           |
| `CLOUDFLARE_ACCESS_AGENT_READ_FEEDBACK`  | `false` | Set to `true` to let OAuth clients read guest comments.                |
| `CLOUDFLARE_ACCESS_AGENT_WRITE_COMMENTS` | `false` | Set to `true` to let OAuth clients comment, reply and resolve.         |

Limits and durations accept positive integers. For 10 GiB of storage and 100 MiB per upload, put these values in your Compose `.env` and run `docker compose up -d`.

```dotenv
STORAGE_LIMIT_BYTES=10737418240
UPLOAD_LIMIT_BYTES=104857600
```

<details>
<summary>Compose, standalone, CLI and development settings</summary>

| Variable              | Default                      | Purpose                                                                                            |
| --------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `ARTIFACT_IMAGE`      | `bibliotheca:local`          | Compose image. Set to a published GHCR image to use a prebuilt version.                            |
| `HOST_PORT`           | `3000`                       | Compose publishes this port on `127.0.0.1`. Match `ADMIN_ORIGIN` to the URL visitors use.          |
| `HOST`                | `127.0.0.1`                  | Standalone bind address (`--host`). The container listens on `0.0.0.0`.                            |
| `PORT`                | `3000`                       | Standalone listening port (`--port`). Compose maps `HOST_PORT` to container port 3000.             |
| `DATA_DIR`            | `./data`                     | Standalone data directory (`--data-dir`). Compose mounts the volume at `/data`.                    |
| `SESSION_TTL_SECONDS` | `604800`                     | Alternative owner session duration when `SESSION_TTL_DAYS` is unset. Compose always supplies days. |
| `BIBLIOTHECA_URL`     | `http://localhost:3000`      | CLI server URL (`--url`). The client appends `/mcp`.                                               |
| `BIBLIOTHECA_TOKEN`   | Required for client commands | CLI access token from **Settings → Access & account**.                                             |
| `NODE_ENV`            | Unset                        | `production` serves built branding assets in Node.js. The container sets this automatically.       |
| `FFMPEG`              | `ffmpeg`                     | Executable used by `npm run demo:record`.                                                          |

The demo recorder passes the system `PATH` to the test server. In CI, GitHub Actions supplies `GITHUB_STEP_SUMMARY` so the coverage script can append its report.

</details>

## Backups and upgrades

- **Back up** — Stop the server and copy the entire data directory (mounted at `/data` in Compose). Keep SQLite, files and `share.key` together. Protect the backup like a credential.
- **Restore** — Copy the backup into an empty volume with the same ownership. Start the matching version and verify a file and a share link.
- **Upgrade** — Back up first and reuse the volume and origins. Existing folders move under `/` and unfiled artifacts appear at the root. Legacy folder names containing `/` use `∕` instead. The reserved names `.` and `..` become `Folder`, with a suffix for collisions. To roll back, restore the pre-upgrade backup with the previous executable.

<details>
<summary>Migrating from environment-based credentials</summary>

Keep the original `SHARE_TOKEN_ENCRYPTION_KEY`. On the first upgrade, supply the existing `ADMIN_PASSWORD` and optional `MCP_BEARER_TOKEN` for one-time import. Update upload clients to use the bearer header.

</details>

## Development and releases

Use Node.js 26, npm, Chrome and Gitleaks 8.30+. Set `ADMIN_PASSWORD` before starting the development server.

```sh
npm ci
npm run hooks  # Scan staged changes for secrets
npm run dev    # Build the UI and watch the server
```

| Task                                             | Command                                                     |
| ------------------------------------------------ | ----------------------------------------------------------- |
| Rebuild the UI                                   | `npm run build:client`                                      |
| Check formatting and types                       | `npm run format:check && npm run lint && npm run typecheck` |
| Run unit and integration tests                   | `npm test`                                                  |
| Run one layer                                    | `npm run test:unit` or `npm run test:integration`           |
| Run browser tests in Chrome                      | `npm run test:browser`                                      |
| Run a single feature                             | `npm run test:browser -- comments.spec.ts`                  |
| Test the offline demo                            | `npm run test:demo`                                         |
| Build and test the executable in `dist/`         | `npm run binary && npm run test:binary`                     |
| Regenerate the video, animation and social image | `npm run demo:record`                                       |

Browser tests start an isolated server and temporary SQLite database per test. See [browser scenarios](tests/browser), [unit tests](tests/unit) and [integration tests](tests/integration).

Recording requires FFmpeg with H.264 and animated WebP support and uses port 3297. Each push to `main` builds and tests the demo, then deploys it to GitHub Pages when the repository is public. Manual runs build and test by default. Select **Deploy the demo to GitHub Pages** on `main` to republish.

Send focused pull requests with regression tests. Report security concerns privately via [SECURITY.md](.github/SECURITY.md).

Wait for **Build** and **Static demo** to pass on `main`, then tag that commit with `vX.Y.Z` matching the package version. The release reuses the tested archives and tags the multi-platform image by its recorded digest, even if `latest` has moved. GitHub publishes the archives with SHA-256 checksums.

If the build artifacts have expired, rerun all jobs in that commit’s **Build** workflow before retrying **Release**. Rebuilding an older commit also updates `latest`.

### Test coverage

Run `npm run coverage` with Node.js 26. Open `dist/coverage/index.html` for uncovered lines and branches. Commit the regenerated `demo/assets/coverage.svg` if it changes.

The badge measures server lines exercised by Vitest unit and integration tests, including CLI commands. Browser and offline demo tests run separately. CI verifies the badge and uploads the HTML report as **server-coverage** on [pull requests](https://github.com/iosifache/bibliotheca/actions/workflows/ci.yml) and [main builds](https://github.com/iosifache/bibliotheca/actions/workflows/build.yml).
