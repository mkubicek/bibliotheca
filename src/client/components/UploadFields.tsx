import { acceptedFiles } from "../../server/documents/formats";
import { useState } from "react";
import { Input } from "./ui/input";
import { fileDefaults, type Draft } from "@/lib/uploads";
export function UploadFields({
  items,
  update,
}: {
  items: Draft[];
  update: (items: Draft[]) => void;
}) {
  const [draft, setDraft] = useState({ title: "", slug: "" });
  function select(files: File[]) {
    const defaults = files.map(fileDefaults);
    if (!items.length && defaults.length === 1) {
      defaults[0].title = draft.title || defaults[0].title;
      defaults[0].slug = draft.slug || defaults[0].slug;
    } else if (items.length === 1 && defaults.length === 1) {
      defaults[0] = { ...items[0], file: files[0] };
    }
    update(defaults);
  }
  return (
    <>
      <label className="field-label rounded-lg border border-dashed p-3">
        File
        <Input
          type="file"
          multiple
          accept={acceptedFiles}
          required={!items.length}
          onChange={(e) => select(Array.from(e.target.files ?? []))}
        />
      </label>
      {(items.length ? items : [draft]).map((item, index) => {
        function change(key: "title" | "slug", value: string) {
          if (!items.length) setDraft({ ...draft, [key]: value });
          else
            update(
              items.map((d, i) => (i === index ? { ...d, [key]: value } : d)),
            );
        }
        return (
          <div key={index} className="grid gap-2 sm:grid-cols-2">
            {items[index] && (
              <p className="text-xs break-all sm:col-span-2">
                {items[index].file.name}
              </p>
            )}
            <label className="field-label">
              Title
              <Input
                required
                maxLength={200}
                value={item.title}
                onChange={(e) => change("title", e.target.value)}
              />
            </label>
            <label className="field-label">
              Slug
              <Input
                required
                maxLength={100}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                value={item.slug}
                onChange={(e) => change("slug", e.target.value)}
              />
            </label>
          </div>
        );
      })}
    </>
  );
}
