import { htmlSearchText, markdownSearchText } from "../src/server/search";
import { currentTheme } from "@/lib/theme";
import { renderShareShell } from "../src/server/share-shell";
import logo from "../src/client/public/bibliotheca.svg?inline";
import touchControls from "./touch.js?raw";
import { draft, question, reply } from "./review";
import llm from "./examples/llm.html?raw";
import tls from "./examples/tls.html?raw";
import flight from "./examples/flight-16.md?raw";
import { renderMarkdown } from "../src/server/markdown";

const catalog = [
  {
    slug: "llm",
    folder: null,
    title: "Inside a language model",
    format: "HTML",
    versions: [llm],
    comments: ["Try selecting “cat” to see the causal mask."],
  },
  {
    slug: "tls",
    folder: null,
    title: "How TLS 1.3 works",
    format: "HTML",
    versions: [tls],
    comments: [
      "Which messages can an observer read?",
      "The first two rows are sent in cleartext in this example.",
    ],
  },
  {
    slug: "flight-16",
    folder: "Reports",
    title: "Two catches, one flight",
    format: "Markdown",
    versions: [draft(flight), flight],
    comments: [question, reply],
  },
];
function preview(source: string, format: string) {
  const doc =
    format === "Markdown" ? renderMarkdown(source, currentTheme()) : source;
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src ${format === "HTML" ? "'unsafe-inline'" : "'none'"}; base-uri 'none'; form-action 'none'">`;
  const controls = format === "HTML" ? `<script>${touchControls}</script>` : "";
  return doc.replace(
    /<head>|<html lang="en">/,
    (match) => match + policy + controls,
  );
}

const encoder = new TextEncoder();
const samples = catalog.map((item, index) => {
  const fileType = item.format.toLowerCase();
  const filename = item.slug + (fileType === "html" ? ".html" : ".md");
  const revisions = item.versions.map((source, i) => ({
    revision: i + 1,
    filename,
    fileType,
    sizeBytes: encoder.encode(source).length,
    createdAt: new Date(Date.UTC(2026, 11, 22 - index, 10 + i)).toISOString(),
  }));
  const latest = revisions.at(-1)!;
  const artifact = {
    id: item.slug,
    title: item.title,
    slug: item.slug,
    fileType,
    mediaType: fileType === "html" ? "text/html" : "text/markdown",
    originalName: filename,
    sizeBytes: latest.sizeBytes,
    folderId: item.folder,
    folderName: item.folder,
    createdAt: revisions[0].createdAt,
    updatedAt: latest.createdAt,
    shared: !!item.folder,
    commentsEnabled: !!item.folder,
    expiresAt: null,
    unread: 0,
  };
  const comments = item.comments.map((body, i) => ({
    id: String(i),
    body,
    authorType: i ? "owner" : "guest",
    displayName: i ? "Owner" : "Alex",
    annotation: null,
    createdAt: latest.createdAt,
  }));
  return {
    item,
    artifact,
    revisions,
    comments,
    search: [
      item.title,
      item.slug,
      (fileType === "html" ? htmlSearchText : markdownSearchText)(
        item.versions.at(-1)!,
      ),
    ].map((value) => value.toLowerCase()),
  };
});
const storage = {
  used: samples
    .flatMap((s) => s.revisions)
    .reduce((total, r) => total + r.sizeBytes, 0),
  limit: 1024 ** 3,
};
const folders = [
  {
    id: "Reports",
    name: "Reports",
    path: "/Reports",
    parentId: null,
    artifactCount: samples.filter((s) => s.item.folder === "Reports").length,
  },
];
function find(id: string) {
  const sample = samples.find((s) => s.artifact.id === id);
  if (!sample) throw Error("Unknown sample");
  return sample;
}

// Only the offline entry point imports these fixtures. Unmatched reads fail locally.
export const library = {
  label: "Read-only demo",
  readOnly: "The demo is read-only",
  logo,
  read(path: string) {
    const url = new URL(path, "https://demo.invalid");
    if (url.pathname === "/api/mcp-configuration") {
      return {
        tokens: [
          { id: "editor", name: "Editor (demo)", commentAccess: "none" },
          {
            id: "reviewer",
            name: "Review assistant (demo)",
            commentAccess: "read",
          },
        ],
      };
    }
    if (url.pathname === "/api/folders") return { folders };
    if (url.pathname === "/api/artifacts") {
      const folder = url.searchParams.get("folder");
      const search = url.searchParams.get("search")?.trim().toLowerCase() ?? "";
      return {
        storage,
        artifacts: samples
          .filter(
            (s) =>
              (!folder || (s.item.folder ?? "unfiled") === folder) &&
              s.search.some((value) => value.includes(search)),
          )
          .map((s) => s.artifact),
      };
    }
    const [, , , id, resource, revision] = url.pathname.split("/");
    const { artifact, item, comments, revisions } = find(id);
    if (!resource) return { artifact, comments, share: null };
    if (resource === "revisions") {
      if (!revision) return [...revisions];
      return {
        html: preview(item.versions[Number(revision) - 1], item.format),
      };
    }
    throw Error("Unsupported demo action");
  },
  download(id: string, revision: number) {
    const { item } = find(id);
    return (
      "data:application/octet-stream;charset=utf-8," +
      encodeURIComponent(item.versions[revision - 1])
    );
  },
  preview(id: string) {
    const { item, artifact, comments } = find(id);
    return renderShareShell({
      logo,
      data: {
        artifact,
        comments,
        theme: currentTheme(),
        document: preview(item.versions.at(-1)!, item.format),
      },
    });
  },
};
