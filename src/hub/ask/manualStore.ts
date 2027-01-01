// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** The user's own copy of the official Competition Manual: read in a worker, kept in this app's storage on this computer. */

import type { Library } from "./library";

const DATABASE = "ask-manual";
const STORE = "manual";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function use<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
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

export async function loadManual(): Promise<Library | null> {
  return (await use("readonly", (store) => store.get("current"))) ?? null;
}

export async function saveManual(manual: Library): Promise<void> {
  await use("readwrite", (store) => store.put(manual, "current"));
}

export async function readManualFile(data: ArrayBuffer): Promise<Library> {
  return ((await inWorker(data, false)) as { library: Library }).library;
}

/** Any PDF: its text, or the manual's sections when it is the Competition Manual. */
export function readPdf(data: ArrayBuffer): Promise<{ library: Library } | { text: string }> {
  return inWorker(data, true);
}

function inWorker(data: ArrayBuffer, any: boolean): Promise<{ library: Library } | { text: string }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("../bundles/askManualWorker.js", { type: "module" });
    worker.onmessage = (event) => {
      const { library, text, error } = event.data ?? {};
      if (library === undefined && text === undefined && error === undefined) return;
      worker.terminate();
      if (error !== undefined) reject(new Error(error));
      else resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error("The PDF could not be read. " + (event.message ?? "")));
    };
    worker.postMessage({ data: new Uint8Array(data), any }, [data]);
  });
}
