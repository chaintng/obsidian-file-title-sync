import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildFileBaseName,
  getFolderNoteRenameTargetPath,
  getTitleFileBaseName,
  isPathInExcludedFolders,
  isFolderNote,
  readFrontmatterTitle,
  selectCanonicalTitle,
  selectRenameTitle,
  splitLines,
} from "../main";

describe("metadata filename source", () => {
  it("uses filename frontmatter before title and sanitizes it for renames", () => {
    const lines = splitLines(`---
filename: "My Draft (v2)!"
title: Existing Title
---

# Heading Title
`);

    const renameTitle = selectRenameTitle({
      lines,
      canonicalTitle: "Existing Title",
    });

    assert.equal(renameTitle, "My Draft (v2)!");
    assert.equal(buildFileBaseName(renameTitle, "sanitize"), "My-Draft-v2");
  });

  it("falls back to title frontmatter when filename frontmatter is missing", () => {
    const lines = splitLines(`---
title: Existing Title
---

# Heading Title
`);

    assert.equal(readFrontmatterTitle(lines), "Existing Title");
    assert.equal(
      selectRenameTitle({
        lines,
        canonicalTitle: "Existing Title",
      }),
      "Existing Title",
    );
  });

  it("ignores blank filename frontmatter", () => {
    const lines = splitLines(`---
filename: "   "
title: Existing Title
---

# Heading Title
`);

    assert.equal(
      selectRenameTitle({
        lines,
        canonicalTitle: "Existing Title",
      }),
      "Existing Title",
    );
  });
});

describe("global excluded folders", () => {
  it("matches files inside normalized excluded folders", () => {
    assert.equal(
      isPathInExcludedFolders("Projects/Drafts/Note.md", [
        "/Projects/Drafts/",
      ]),
      true,
    );
    assert.equal(
      isPathInExcludedFolders("Projects/Published/Note.md", [
        "/Projects/Drafts/",
      ]),
      false,
    );
  });
});

describe("folder notes", () => {
  it("detects index.md files inside a named folder as folder notes", () => {
    assert.equal(
      isFolderNote({
        basename: "index",
        parent: { name: "Project Alpha", path: "Projects/Project Alpha" },
      }),
      true,
    );
    assert.equal(
      isFolderNote({
        basename: "Project Alpha",
        parent: { name: "Projects", path: "Projects" },
      }),
      false,
    );
  });

  it("uses the parent folder name as the filename title source for folder notes", () => {
    const folderNote = {
      basename: "index",
      parent: { name: "Project Alpha", path: "Projects/Project Alpha" },
    };

    assert.equal(getTitleFileBaseName(folderNote), "Project Alpha");
    assert.equal(
      selectCanonicalTitle({
        primarySource: "filename",
        lines: splitLines(""),
        fileBasename: getTitleFileBaseName(folderNote),
      }),
      "Project Alpha",
    );
  });

  it("builds a parent folder rename target for matching folder notes", () => {
    const folderNote = {
      basename: "index",
      parent: {
        name: "Project Alpha",
        path: "Projects/Project Alpha",
        parent: { path: "Projects" },
      },
    };

    assert.equal(
      getFolderNoteRenameTargetPath(folderNote, "project-beta"),
      "Projects/project-beta",
    );
    assert.equal(
      getFolderNoteRenameTargetPath(folderNote, "project-beta", 2),
      "Projects/project-beta-3",
    );
  });
});


describe("automatic title sync", () => {
  it("debounces title edits per note and never triggers when the delay is zero", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
    t.after(() => {
      if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    });
    const { default: FileTitleSyncPlugin } = await import("../main");
    const { TFile } = await import("obsidian");
    const file = Object.assign(new TFile(), { extension: "md", path: "draft.md" });
    let content = "# Draft";
    const editor = { getValue: () => content };
    const handlers = new Map<string, (...args: any[]) => void>();
    const synced: unknown[] = [];
    const plugin = new FileTitleSyncPlugin() as any;
    plugin.app = {
      workspace: {
        getActiveFile: () => file,
        getActiveViewOfType: () => ({ file, editor, save: async () => {} }),
        on: (event: string, handler: (...args: any[]) => void) => {
          handlers.set(event, handler);
        },
      },
      vault: { getAbstractFileByPath: () => file },
    };
    plugin.syncFile = async (current: unknown) => { synced.push(current); };
    plugin.saveData = async () => {};
    await plugin.onload();
    t.after(() => plugin.onunload());

    const edit = (value: string) => {
      content = value;
      handlers.get("editor-change")!(editor, { file });
    };
    const tick = async (milliseconds: number) => {
      t.mock.timers.tick(milliseconds);
      await plugin.syncQueue;
    };

    edit("# Draft\n\nBody only");
    await tick(10_000);
    assert.deepEqual(synced, []);

    edit("# New title");
    await tick(9_000);
    edit("# Final title");
    await tick(9_999);
    assert.deepEqual(synced, []);
    await tick(1);
    assert.deepEqual(synced, [file]);

    edit("# Cancel a queued sync");
    plugin.settings.autoSyncDelaySeconds = 0;
    await plugin.saveSettings();
    edit("# Disabled");
    await tick(10_000);
    assert.deepEqual(synced, [file]);
  });
});
