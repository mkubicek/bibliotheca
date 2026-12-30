import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod/v4";
import { guarded, refuse, reply } from "./comment-tools.js";
import type { ArtifactRepository } from "./artifacts.js";
import type { AppConfig } from "./config.js";
import type { Section } from "./documents/index.js";
import { placeUrl, type Place } from "./library-links.js";
import { passageFinder, readSections, title } from "./passages.js";

interface Dependencies {
  config: AppConfig;
  artifacts: ArtifactRepository;
}

const problems = {
  missing:
    "This is not in the text. Copy it from read_document word for word, or name a section",
  ambiguous: "This occurs more than once. Quote more words",
  split: "This runs across two sections or pages. Quote from one of them",
};

/** The first words of a section, as many as it takes to tell them apart. */
function opening(text: string, find: ReturnType<typeof passageFinder>) {
  const words = text.split(/\s+/);
  for (let count = 8; count <= 40; count += 8) {
    const quote = words.slice(0, count).join(" ").slice(0, 300);
    if (typeof find({ quote }) !== "string") return quote;
  }
  return undefined;
}

function sectionPlace(
  name: string,
  sections: Section[],
  paged: boolean,
  find: ReturnType<typeof passageFinder>,
): Place | string {
  const same = (value: string) => title(value).toLowerCase() === wanted;
  const wanted = title(name).toLowerCase();
  const found = sections.filter((section) => same(section.title));
  if (!found.length)
    return "There is no section of this name. Take it from read_document, or quote its first words";
  if (found.length > 1)
    return "Several sections have this name. Quote the first words of the one you mean";
  if (paged) return { page: sections.indexOf(found[0]) + 1 };
  const quote = opening(found[0].text, find);
  return quote
    ? { quote }
    : "The first words of this section occur more than once. Quote a passage in it";
}

/** The MCP tool that makes links to places in a document. */
export function registerLinkTools(
  server: McpServer,
  { config, artifacts }: Dependencies,
): void {
  server.registerTool(
    "link_to_passages",
    {
      title: "Get links to passages or sections",
      description:
        "Get links that open a PDF, EPUB, DOCX, HTML or Markdown artifact at a passage, highlighted, or at a chapter, heading or page. " +
        "Use it whenever you refer the user to a place in a document: in the chat, or in an HTML or Markdown artifact you write, as an ordinary link such as [Chapter 3](url). There a press opens the place, with a way back. " +
        "A quote of 5 to 15 words is best: copy it from read_document. Give the links unchanged, and do not make up your own. " +
        "Only the owner can follow them; guests with a share link get the text without the address. " +
        "save_summary makes its own references and needs none of these.",
      inputSchema: {
        id: z.string().uuid().describe("The artifact the links lead into"),
        places: z
          .array(
            z.object({
              quote: z
                .string()
                .min(1)
                .max(300)
                .optional()
                .describe("Words of the passage, within one section or page"),
              section: z
                .string()
                .min(1)
                .max(200)
                .optional()
                .describe(
                  "Instead of a quote: the name of a section as read_document gives it, such as “Chapter 3” or, in a PDF, “Page 12”",
                ),
            }),
          )
          .min(1)
          .max(50),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id, places }) =>
      guarded(async () => {
        const artifact = artifacts.getArtifact(id);
        if (!artifact)
          return refuse("artifact_not_found", "Artifact not found");
        const sections = await readSections(artifact, () =>
          artifacts.readArtifactFile(artifact),
        );
        const find = passageFinder(sections);
        // In the order asked for, so that one bad quote does not cost the rest.
        const links = places.map(({ quote, section }) => {
          if (quote === undefined) {
            if (section === undefined)
              return { problem: "Give a quote or the name of a section" };
            const paged = artifact.fileType === "pdf";
            const place = sectionPlace(section, sections, paged, find);
            return typeof place === "string"
              ? { section, problem: place }
              : { section, url: placeUrl(config, id, place) };
          }
          const passage = find({ quote });
          if (typeof passage === "string")
            return { quote, problem: problems[passage] };
          const words = passage.quote.replace(/\s+/g, " ");
          return {
            quote,
            section: passage.label || undefined,
            url: placeUrl(config, id, { quote: words }),
          };
        });
        return reply({ title: artifact.title, links });
      }),
  );
}
