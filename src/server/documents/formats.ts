// Pure data, also imported by the upload UI. Keep Node dependencies out.
export const formats = {
  pdf: "application/pdf",
  epub: "application/epub+zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type DocumentType = keyof typeof formats;
export const documentTypes = Object.keys(formats) as DocumentType[];
export const documentLabels = documentTypes.join(", ").toUpperCase();
export const acceptedFiles = [
  ".html",
  ".htm",
  ".md",
  ".markdown",
  ".png",
  ".jpg",
  ".jpeg",
  ...documentTypes.map((type) => "." + type),
].join(",");
export function isDocument(type: string): type is DocumentType {
  return Object.hasOwn(formats, type);
}
