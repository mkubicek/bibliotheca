function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity: string) => {
      if (entity[0] === "#") {
        const hexadecimal = entity[1]?.toLowerCase() === "x";
        const parsed = Number.parseInt(
          entity.slice(hexadecimal ? 2 : 1),
          hexadecimal ? 16 : 10,
        );
        return Number.isFinite(parsed) && parsed > 0 && parsed <= 0x10ffff
          ? String.fromCodePoint(parsed)
          : match;
      }
      return named[entity.toLowerCase()] ?? match;
    },
  );
}

export const SEARCH_TEXT_LIMIT = 5_000_000;

export function normalizeSearchText(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, SEARCH_TEXT_LIMIT);
}

export function htmlSearchText(value: string): string {
  return normalizeSearchText(
    decodeEntities(
      value
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(
          /<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
          " ",
        )
        .replace(/<[^>]+>/g, " "),
    ),
  );
}

export function markdownSearchText(value: string): string {
  return normalizeSearchText(
    value
      .replace(/^---\s*$[\s\S]*?^---\s*$/m, " ")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[`*_~>#|]/g, " "),
  );
}
