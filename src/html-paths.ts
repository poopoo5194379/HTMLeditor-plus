export function resolveVaultPath(reference: string, base: string): { path: string; fragment: string } | null {
  const href = reference.trim();
  if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|[?#])/i.test(href)) return null;
  const [encoded = ""] = href.split(/[?#]/, 1);
  let path: string;
  try { path = decodeURIComponent(encoded); } catch { return null; }
  if (!path || /[\\:\x00-\x1f]/.test(path) || path.startsWith("//") || /%(?:2f|5c)/i.test(encoded)) return null;
  const parts = path.startsWith("/") ? [] : base.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      if (part.startsWith(".")) return null;
      parts.push(part);
    }
  }
  const directory = /(?:\/|(?:^|\/)\.{1,2})$/.test(path);
  const hash = href.indexOf("#");
  return { path: parts.join("/") + (directory && parts.length ? "/" : ""), fragment: hash < 0 ? "" : href.slice(hash) };
}

export function documentBase(path: string, href?: string): string | null {
  if (!href?.trim() || /^[?#]/.test(href.trim())) return path;
  return resolveVaultPath(href, path)?.path ?? null;
}

export function encodeVaultPath(path: string): string {
  return path.split("/").map((part) => encodeURIComponent(part).replaceAll("'", "%27")).join("/");
}

export function relativeVaultHref(path: string, from: string): string {
  const parent = from.split("/").slice(0, -1);
  const target = path.split("/");
  let shared = 0;
  while (shared < parent.length && shared < target.length - 1 && parent[shared] === target[shared]) shared++;
  const relative = "../".repeat(parent.length - shared) + encodeVaultPath(target.slice(shared).join("/"));
  return relative || "./";
}

export function srcsetCandidates(value: string): Array<{ url: string; descriptor: string; start: number }> {
  const candidates: Array<{ url: string; descriptor: string; start: number }> = [];
  let offset = 0;
  while (offset < value.length) {
    const match = /^[,\s]*([^\s]+)/.exec(value.slice(offset));
    if (!match?.[1]) break;
    const token = match[1];
    const start = offset + match[0].length - token.length;
    const url = token.replace(/,+$/, "");
    offset += match[0].length;
    const comma = token.endsWith(",") ? offset - 1 : value.indexOf(",", offset);
    const end = comma === -1 ? value.length : Math.max(offset, comma);
    candidates.push({ url, descriptor: value.slice(offset, end).trim(), start });
    offset = comma === -1 ? value.length : Math.max(offset, comma + 1);
  }
  return candidates;
}
