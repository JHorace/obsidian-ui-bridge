import { App, Notice, normalizePath, stripHeadingForLink } from "obsidian";

/** Show a note in this app. Opens files that exist; never creates or changes one. */
export async function openNote(app: App, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { path, heading } = params;
  if (typeof path !== "string" || !path) throw new Error("no path was given");
  const file = app.vault.getFileByPath(normalizePath(path));
  if (!file) throw new Error(`${path} is not on this device; it may not have synced yet`);

  let subpath: string | undefined;
  let headingFound: boolean | undefined;
  if (typeof heading === "string" && heading) {
    const wanted = stripHeadingForLink(heading).toLowerCase();
    const match = app.metadataCache
      .getFileCache(file)
      ?.headings?.find((h) => stripHeadingForLink(h.heading).toLowerCase() === wanted);
    headingFound = match !== undefined;
    if (match) subpath = `#${stripHeadingForLink(match.heading)}`;
    else new Notice(`${file.basename} has no heading "${heading}"`);
  }

  const leaf = app.workspace.getLeaf(params.new_tab === true ? "tab" : false);
  await leaf.openFile(file, { active: true, ...(subpath ? { eState: { subpath } } : {}) });
  return headingFound === undefined ? {} : { heading_found: headingFound };
}
