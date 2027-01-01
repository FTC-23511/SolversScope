// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Reads dropped files and folders for Ask, and keeps their text in this app's storage on this computer. */

import { createUUID } from "../../shared/util";
import type { Library } from "./library";
import { readPdf } from "./manualStore";
import { isPdf, isReadable, MAX_FOLDER_FILES, refuse, SKIP_FOLDER, toSections, UserFile } from "./userFiles";

const DATABASE = "ask-files";
const STORE = "files";

async function use<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function loadFiles(): Promise<UserFile[]> {
  return (await use("readonly", (store) => store.get("all"))) ?? [];
}

export async function saveFiles(files: UserFile[]): Promise<void> {
  await use("readwrite", (store) => store.put(files, "all"));
}

/** Something that was dropped: a file, or a folder with the readable files in it. */
export interface Dropped {
  name: string;
  folder: boolean;
  files: { path: string; file: File }[];
}

/** Lists what was dropped. Call it in the drop event itself: the browser forgets the items right after. */
export function listDropped(transfer: DataTransfer): Promise<Dropped[]> {
  const entries = [...transfer.items].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
  return Promise.all(
    entries.map(async (entry) => {
      const files: Dropped["files"] = [];
      await walk(entry, "", files);
      return { name: entry.name, folder: entry.isDirectory, files };
    })
  );
}

async function walk(entry: FileSystemEntry, folder: string, out: Dropped["files"]): Promise<void> {
  if (entry.isFile) {
    if (folder !== "" && !isReadable(entry.name)) return;
    if (out.length >= MAX_FOLDER_FILES)
      throw new Error("That folder has too many files. Drop a smaller one, such as your teamcode folder.");
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    out.push({ path: folder + entry.name, file });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    // Gives at most 100 at a time
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (some.length === 0) return;
    for (const child of some) {
      if (child.isDirectory && SKIP_FOLDER.test(child.name)) continue;
      await walk(child, folder + entry.name + "/", out);
    }
  }
}

/** Reads one dropped thing. The official manual gives a manual instead of a file: Ask searches that as rules. */
export async function readDropped(dropped: Dropped): Promise<{ file: UserFile } | { manual: Library }> {
  const sections: UserFile["sections"] = [];
  let count = 0;
  let problem: string | null = null;
  for (const { file } of dropped.files) {
    try {
      const refused = refuse(file.name, file.size);
      if (refused !== null) throw new Error(refused);
      if (isPdf(file.name)) {
        const read = await readPdf(await file.arrayBuffer());
        if ("library" in read) {
          if (!dropped.folder) return { manual: read.library };
          throw new Error("Drop the Competition Manual by itself.");
        }
        sections.push(...toSections(file.name, read.text));
      } else sections.push(...toSections(file.name, await file.text()));
      count++;
    } catch (error) {
      // One bad file doesn't stop a folder
      problem ??= error instanceof Error ? error.message : String(error);
    }
  }
  if (count === 0) throw new Error(problem ?? dropped.name + " has no files that Ask can read.");
  return { file: { id: createUUID(), name: dropped.name, count: dropped.folder ? count : 1, on: true, sections } };
}
