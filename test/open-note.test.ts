import assert from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import { openNote } from "../src/open-note";
import { notices } from "./obsidian-stub";

function fakeApp(headings: string[] = []) {
  const opened: { tab: unknown; path: string; state: unknown }[] = [];
  const file = { path: "a/Note.md", basename: "Note" };
  const app = {
    vault: { getFileByPath: (path: string) => (path === file.path ? file : null) },
    metadataCache: { getFileCache: () => ({ headings: headings.map((heading) => ({ heading })) }) },
    workspace: {
      getLeaf: (tab: unknown) => ({
        openFile: async (f: typeof file, state: unknown) => void opened.push({ tab, path: f.path, state }),
      }),
    },
  };
  return { app: app as unknown as App, opened };
}

test("opens a note in the current tab", async () => {
  const { app, opened } = fakeApp();
  assert.deepEqual(await openNote(app, { path: "a/Note.md", heading: null, new_tab: false }), {});
  assert.deepEqual(opened, [{ tab: false, path: "a/Note.md", state: { active: true } }]);
});

test("opens a new tab when asked", async () => {
  const { app, opened } = fakeApp();
  await openNote(app, { path: "a/Note.md", new_tab: true });
  assert.equal(opened[0]!.tab, "tab");
});

test("scrolls to a heading, whatever its case", async () => {
  const { app, opened } = fakeApp(["Intro", "Part: Two"]);
  assert.deepEqual(await openNote(app, { path: "a/Note.md", heading: "part: two" }), { heading_found: true });
  assert.deepEqual(opened[0]!.state, { active: true, eState: { subpath: "#Part Two" } });
});

test("still opens the note when the heading is missing, and says so", async () => {
  const { app, opened } = fakeApp(["Intro"]);
  assert.deepEqual(await openNote(app, { path: "a/Note.md", heading: "Gone" }), { heading_found: false });
  assert.equal(opened.length, 1);
  assert.match(notices.at(-1)!, /Gone/);
});

test("refuses a note that is not here, without opening anything", async () => {
  const { app, opened } = fakeApp();
  await assert.rejects(openNote(app, { path: "a/Other.md" }), /not on this device/);
  await assert.rejects(openNote(app, { path: 7 }), /no path/);
  assert.equal(opened.length, 0);
});
