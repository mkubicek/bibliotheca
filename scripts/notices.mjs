import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";

const read = (path) => readFileSync(path, "utf8").trim();
function packageNotice(directory, name) {
  const files = readdirSync(directory, { withFileTypes: true }).filter(
    (f) => f.isFile() && /^(licen[cs]e|copying|notice)(\.|-|$)/i.test(f.name),
  );
  if (files.length)
    return files.map((file) => read(join(directory, file.name))).join("\n\n");
  if (name === "cookie-signature") {
    const text = read(join(directory, "Readme.md")).split("## License")[1];
    if (text) return text.trim();
  }
  // 2.3.8 omits the repository's LICENSE from its npm tarball.
  if (name === "saxes") return read("scripts/licenses/saxes.txt");
  if (name === "react-remove-scroll-bar")
    return read("scripts/licenses/react-remove-scroll-bar.txt");
  throw Error("No license notice for " + name);
}

export function notices() {
  const bin = dirname(process.execPath);
  const nodeLicense = [
    join(bin, "LICENSE"),
    resolve(bin, "..", "LICENSE"),
    resolve(bin, "../share/doc/node/LICENSE"),
  ].find((file) => existsSync(file) && read(file).includes("Node.js"));
  if (!nodeLicense)
    throw Error(
      "Build with the official Node.js distribution including its LICENSE",
    );
  const entries = ["Node.js " + process.version + "\n\n" + read(nodeLicense)];
  const { packages } = JSON.parse(read("package-lock.json"));
  for (const [directory, info] of Object.entries(packages)) {
    if (
      !directory ||
      (info.dev && directory !== "node_modules/pdfjs-dist") ||
      !existsSync(directory)
    )
      continue;
    const { name, version } = JSON.parse(read(join(directory, "package.json")));
    entries.push(
      name + " " + version + "\n\n" + packageNotice(directory, name),
    );
  }
  return entries.join("\n\n" + "=".repeat(72) + "\n\n") + "\n";
}
