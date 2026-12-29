import { marked } from "marked";

export function renderMarkdownToHtml(md: string): string {
  try {
    const out = marked.parse(md || "", { async: false });
    return typeof out === "string" ? out : String(out);
  } catch {
    return md;
  }
}
