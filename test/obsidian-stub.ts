// Stand-in for the parts of the "obsidian" module that open-note.ts uses at run time.
export const notices: string[] = [];
export class Notice {
  constructor(message: string) {
    notices.push(message);
  }
}
export const normalizePath = (path: string): string => path.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const stripHeadingForLink = (heading: string): string =>
  heading.replace(/[#^|[\]:%\\]/g, " ").replace(/\s+/g, " ").trim();
