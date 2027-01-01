// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Ask tab (SolversScope): a general assistant that also answers questions about the open log and the app, from a small language
 * model on this computer. It only sees the chat and what src/hub/ask/askTools.ts looks up for it. Answers are shown as plain text.
 * Builds everything in its renderer element; the tab's renderer is a no-op.
 */

import { ASK_MODEL, AskReply, AskRequest, AskState, Passage } from "../../shared/ask";
import Log from "../../shared/log/Log";
import { createUUID } from "../../shared/util";
import AskChat, { AskUpdate, Generate } from "../ask/AskChat";
import { Dropped, listDropped, loadFiles, readDropped, saveFiles } from "../ask/fileStore";
import { Library, LibraryIndex } from "../ask/library";
import { loadManual, readManualFile, saveManual } from "../ask/manualStore";
import { FileIndex, isForAsk, MAX_TOTAL_CHARS, UserFile } from "../ask/userFiles";
import { extractAutoShots } from "../autoShotExtract";
import TabController from "./TabController";

type Pending = { onText: (piece: string) => boolean; resolve: (r: any) => void; reject: (e: Error) => void };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

const gb = (bytes: number) => (bytes / 1e9).toFixed(1) + " GB";

export default class AskController implements TabController {
  private static open = new Set<AskController>();
  private static state: AskState | null = null;
  private static pending = new Map<number, Pending>();
  private static wikipedia = new Map<number, (passages: Passage[]) => void>();
  private static nextId = 1;
  /** Whether the model has answered before, so it is probably still in memory. */
  private static warm = false;
  private static guide: Promise<string> | null = null;
  private static library: Promise<LibraryIndex> | null = null;

  /** Files the user added, on or off. The same in every Ask tab. */
  private static files: UserFile[] = [];
  private static filesLoaded: Promise<void> | null = null;

  UUID = createUUID();
  private ROOT: HTMLElement;
  private SETUP = el("section", "ask-setup");
  private CHAT = el("section", "ask-chat");
  private MESSAGES = el("div", "ask-messages");
  private INPUT = el("textarea");
  private SEND = el("button", "ask-send", "Ask");
  private MANUAL = el("button", "", "Add official manual…");
  private REMOVE = document.createElement("button");
  private FILES = el("section", "ask-files");
  private FILE_LIST = el("ul", "ask-file-list");
  private FILE_NOTE = el("p", "ask-file-note");
  private FOOT = el("p", "ask-foot");
  private chat: AskChat | null = null;
  /** The chat being made, from the first letter typed. */
  private opening: Promise<AskChat> | null = null;
  private chatLog: Log | null = null;
  /** The question being answered. */
  private activeId: number | null = null;
  private busy = false;
  /** Counts cleared chats, so a question that was still running can't bring its chat back. */
  private cleared = 0;
  private stopping = false;

  static receive(message: AskReply) {
    if (message.t === "state") {
      AskController.state = message.state;
      AskController.open.forEach((tab) => tab.renderState());
      return;
    }
    if (message.t === "wikipedia") {
      AskController.wikipedia.get(message.id)?.(message.passages);
      AskController.wikipedia.delete(message.id);
      return;
    }
    const pending = AskController.pending.get(message.id);
    if (pending === undefined) return;
    if (message.t === "text") {
      if (pending.onText(message.text)) window.sendMainMessage("ask", { t: "stop", id: message.id } as AskRequest);
      return;
    }
    AskController.pending.delete(message.id);
    AskController.warm = message.t === "done";
    if (message.t === "done") pending.resolve({ text: message.text, reason: message.reason });
    else pending.reject(new Error(message.error));
  }

  constructor(root: HTMLElement) {
    this.ROOT = root.querySelector(".ask") as HTMLElement;
    const head = el("div", "ask-head");
    const clear = el("button", "", "Clear chat");
    clear.title = "Erases this chat from the screen and from the model's memory. Chats are never saved.";
    clear.addEventListener("click", () => {
      this.reset();
      this.INPUT.value = "";
      this.send({ t: "forget" });
      this.INPUT.focus();
    });
    const file = el("button", "", "Show model file");
    file.title = "Copy this file to a USB drive to set up Ask on another computer";
    file.addEventListener("click", () => this.send({ t: "showFile" }));
    const remove = this.REMOVE;
    remove.textContent = "Remove model…";
    remove.addEventListener("click", () => this.send({ t: "remove" }));
    head.append(
      el("h2", "", "Ask"),
      el("span", "ask-private", "Runs on this computer. Nothing you ask is sent anywhere.")
    );
    this.MANUAL.addEventListener("click", () => this.pickManual());
    head.append(clear, this.MANUAL, file, remove);

    const form = el("form", "ask-form");
    this.INPUT.placeholder = "Ask anything, or ask about the open log";
    this.INPUT.rows = 2;
    this.INPUT.maxLength = 1000;
    this.INPUT.setAttribute("aria-label", "Your question");
    this.INPUT.addEventListener("input", () => void this.warmUp());
    this.INPUT.addEventListener("keydown", (event) => {
      // Shortcuts like Space (play) must not fire while typing
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!this.busy) this.submit(this.INPUT.value);
      }
    });
    this.SEND.type = "submit";
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.busy) this.stop();
      else this.submit(this.INPUT.value);
    });
    form.append(this.INPUT, this.SEND);
    this.MESSAGES.setAttribute("aria-live", "polite");
    this.buildFiles();
    this.CHAT.append(head, this.FILES, this.MESSAGES, form, this.FOOT);
    this.ROOT.append(this.SETUP, this.CHAT);
    AskController.open.add(this);
    this.reset();
    this.renderState();
    this.send({ t: "state" });
    this.showLibrary();
    this.renderFiles();
    AskController.filesLoaded ??= loadFiles()
      .then((files) => {
        AskController.files = files;
        AskController.filesChanged();
      })
      .catch(() => {});
  }

  // -------------------------------------------------------------------------------------------
  // The user's own files
  // -------------------------------------------------------------------------------------------

  private buildFiles() {
    const box = el("div", "ask-drop");
    const pick = el("button", "", "Choose files…");
    pick.addEventListener("click", () => {
      const input = el("input");
      input.type = "file";
      input.multiple = true;
      input.addEventListener("change", () =>
        this.addFiles(
          [...(input.files ?? [])].map((file) => ({
            name: file.name,
            folder: false,
            files: [{ path: file.name, file }]
          }))
        )
      );
      input.click();
    });
    box.append(
      el("span", "ask-drop-big", "Drop files here for Ask to read"),
      el("span", "ask-drop-small", "Robot code, notes or PDFs. A whole folder works too. They stay on this computer."),
      pick
    );
    this.FILE_NOTE.setAttribute("role", "status");
    this.FILES.append(box, this.FILE_LIST, this.FILE_NOTE);

    let inside = 0;
    const over = (on: boolean) => box.classList.toggle("over", on);
    this.CHAT.addEventListener("dragenter", (event) => {
      if (event.dataTransfer?.types.includes("Files") !== true) return;
      inside++;
      over(true);
    });
    this.CHAT.addEventListener("dragleave", () => {
      inside = Math.max(0, inside - 1);
      if (inside === 0) over(false);
    });
    this.CHAT.addEventListener("drop", (event) => {
      inside = 0;
      over(false);
      const transfer = event.dataTransfer;
      if (transfer === null || transfer.files.length === 0) return;
      // Beside the box, a log still opens as it does everywhere else in the app
      const inBox = box.contains(event.target as Node);
      const folder = [...transfer.items].some((item) => item.webkitGetAsEntry()?.isDirectory);
      if (!inBox && !folder && ![...transfer.files].every((file) => isForAsk(file.name))) return;
      event.preventDefault();
      event.stopPropagation();
      listDropped(transfer).then(
        (dropped) => this.addFiles(dropped),
        (error) => this.noteFiles(error instanceof Error ? error.message : String(error), true)
      );
    });
  }

  private noteFiles(text: string, bad = false) {
    this.FILE_NOTE.textContent = text;
    this.FILE_NOTE.classList.toggle("ask-bad", bad);
    this.FILE_NOTE.hidden = text === "";
  }

  private async addFiles(dropped: Dropped[]) {
    const problems: string[] = [];
    const added: string[] = [];
    await AskController.filesLoaded;
    for (const item of dropped) {
      this.noteFiles("Reading " + item.name + "…");
      try {
        const read = await readDropped(item);
        if ("manual" in read) {
          await AskController.useManual(read.manual);
          added.push("the official manual (" + read.manual.manualVersion + ")");
          continue;
        }
        // The same name again is a newer copy
        const others = AskController.files.filter((file) => file.name !== read.file.name);
        const size = [...others, read.file]
          .flatMap((file) => file.sections)
          .reduce((sum, section) => sum + section.text.length, 0);
        if (size > MAX_TOTAL_CHARS)
          throw new Error("There is no room for " + item.name + ". Remove a file, or add a smaller one.");
        const files = [...others, read.file];
        await saveFiles(files);
        AskController.files = files;
        added.push(item.name);
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    AskController.filesChanged();
    this.noteFiles(
      [added.length > 0 ? "Added " + added.join(", ") + ". Ask a question about it." : "", ...problems]
        .join(" ")
        .trim(),
      problems.length > 0
    );
  }

  private static filesChanged() {
    const index = new FileIndex(AskController.files);
    AskController.open.forEach((tab) => {
      tab.chat?.setFiles(index);
      tab.renderFiles();
    });
  }

  private async changeFiles(files: UserFile[]) {
    AskController.files = files;
    AskController.filesChanged();
    this.noteFiles("");
    try {
      await saveFiles(files);
    } catch {
      this.noteFiles("That change could not be saved. It lasts until SolversScope closes.", true);
    }
  }

  private renderFiles() {
    this.FILE_LIST.replaceChildren();
    this.FILE_LIST.hidden = AskController.files.length === 0;
    this.FILES.classList.toggle("has-files", AskController.files.length > 0);
    if (this.FILE_NOTE.textContent === "") this.FILE_NOTE.hidden = true;
    for (const file of AskController.files) {
      const item = el("li");
      const label = el("label");
      const box = el("input");
      box.type = "checkbox";
      box.checked = file.on;
      box.title = "Let Ask read this";
      box.addEventListener("change", () =>
        this.changeFiles(AskController.files.map((f) => (f.id === file.id ? { ...f, on: box.checked } : f)))
      );
      label.append(box, el("span", "", file.name + (file.count > 1 ? " (" + file.count + " files)" : "")));
      const remove = el("button", "ask-file-remove", "✕");
      remove.title = "Remove " + file.name + " from Ask. Your own copy isn't touched.";
      remove.setAttribute("aria-label", "Remove " + file.name);
      remove.addEventListener("click", () => this.changeFiles(AskController.files.filter((f) => f.id !== file.id)));
      item.append(label, remove);
      this.FILE_LIST.append(item);
    }
  }

  // -------------------------------------------------------------------------------------------
  // FTC library
  // -------------------------------------------------------------------------------------------

  /** What ships with the app, plus the official manual if someone added it on this computer. */
  private static loadLibrary(): Promise<LibraryIndex> {
    AskController.library ??= (async () => {
      const shipped: Library = await (await fetch("ask/library.json")).json();
      const manual = await loadManual().catch(() => null);
      return new LibraryIndex(
        manual === null ? shipped : { ...shipped, sections: [...shipped.sections, ...manual.sections] },
        manual?.manualVersion ?? null
      );
    })();
    return AskController.library;
  }

  private async showLibrary(note = "") {
    let rules = "";
    try {
      const { library, addedManual } = await AskController.loadLibrary();
      rules = " FTC rules are from manual version " + library.manualVersion + " (" + library.manualDate + ")";
      if (addedManual !== null) rules += ", plus your copy of " + addedManual;
      rules += ". Check the current manual before you rely on a rule.";
      this.MANUAL.textContent = addedManual === null ? "Add official manual…" : "Replace manual…";
    } catch {
      rules = " The FTC library could not be read.";
    }
    this.MANUAL.title =
      "Choose the Competition Manual PDF that your team got from FIRST, so Ask can search its exact words. It stays on this computer.";
    this.FOOT.textContent =
      note !== "" ? note : "Small models make mistakes. Open “Looked up” to check where an answer came from." + rules;
  }

  private static async useManual(manual: Library) {
    await saveManual(manual);
    AskController.library = null;
    AskController.open.forEach((tab) => {
      if (!tab.busy) tab.chat = tab.opening = null;
      tab.showLibrary();
    });
  }

  private pickManual() {
    const input = el("input");
    input.type = "file";
    input.accept = ".pdf";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (file === undefined) return;
      this.MANUAL.disabled = true;
      this.FOOT.textContent = "Reading the manual…";
      try {
        await AskController.useManual(await readManualFile(await file.arrayBuffer()));
      } catch (error) {
        this.showLibrary(error instanceof Error ? error.message : String(error));
      }
      this.MANUAL.disabled = false;
    });
    input.click();
  }

  private send(message: AskRequest) {
    window.sendMainMessage("ask", message);
  }

  // -------------------------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------------------------

  private renderState() {
    if (!this.ROOT.isConnected && this.ROOT.childElementCount === 0) return;
    const state = AskController.state;
    this.CHAT.hidden = state?.s !== "ready";
    this.REMOVE.hidden = state?.s === "ready" && state.bundled;
    this.SETUP.hidden = state === null || state.s === "ready";
    if (state === null || state.s === "ready") return;
    const box = this.SETUP;

    box.replaceChildren(el("h2", "", "Ask"));
    if (state.s === "unsupported") {
      box.append(el("p", "", state.why));
    } else if (state.s === "checking") {
      box.append(el("p", "", "Checking the file…"));
    } else {
      box.append(
        el(
          "p",
          "",
          "Ask anything: a general question, help with code, or something about the open log, like “When did we miss?”. The answers come from " +
            ASK_MODEL.name +
            "'s small AI model, which runs on this computer and works without internet."
        ),
        el(
          "p",
          "",
          "Its model (" +
            gb(ASK_MODEL.bytes) +
            ") isn't set up yet, and Ask never uses the internet, so it can't download it. Get SolversScope-Windows-model.part1 and .part2 from the SolversScope Releases page on GitHub (use the same two files on a Mac), keep them in one folder, press the button and choose either one. SolversScope joins them for you. The whole file, " +
            ASK_MODEL.file +
            ", works too."
        )
      );
      if (state.lowMemory) {
        box.append(
          el(
            "p",
            "ask-bad",
            "This computer has less than 8 GB of memory. The model will probably be too slow or not start."
          )
        );
      }
      if (state.error !== undefined) box.append(el("p", "ask-bad", state.error));
      const pick = el("button", "ask-primary", "Choose the model file…");
      pick.addEventListener("click", () => this.send({ t: "pickFile" }));
      const row = el("div", "ask-row");
      row.append(pick);
      box.append(row);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Chat
  // -------------------------------------------------------------------------------------------

  private reset() {
    if (this.busy) this.stop();
    this.chat = null;
    this.opening = null;
    this.cleared++;
    this.chatLog = window.log;
    this.MESSAGES.replaceChildren();
  }

  private stop() {
    this.stopping = true;
    if (this.activeId !== null) this.send({ t: "stop", id: this.activeId });
  }

  private generate: Generate = (prompt, maxTokens, onText) => {
    if (this.stopping) return Promise.resolve({ text: "", reason: "cancelled" });
    const id = AskController.nextId++;
    this.activeId = id;
    return new Promise((resolve, reject) => {
      AskController.pending.set(id, { onText, resolve, reject });
      this.send({ t: "generate", id, prompt, maxTokens });
    });
  };

  private searchWikipedia = (question: string): Promise<Passage[]> => {
    const id = AskController.nextId++;
    return new Promise((resolve) => {
      AskController.wikipedia.set(id, resolve);
      this.send({ t: "wikipedia", id, question });
    });
  };

  /** A new chat, about the log that is open now. */
  private async openChat(): Promise<AskChat> {
    AskController.guide ??= fetch("guide/guide.md").then((r) => r.text());
    const log = window.log;
    return new AskChat(
      {
        log,
        guide: await AskController.guide.catch(() => ""),
        library: await AskController.loadLibrary(),
        files: new FileIndex(AskController.files),
        wikipedia: this.searchWikipedia,
        shots: () => extractAutoShots().map((s) => ({ time: s.time, result: s.robotSimResult }))
      },
      this.generate
    );
  }

  /** Someone starts typing the first question: start the model and have it read its instructions meanwhile. */
  private async warmUp() {
    if (this.busy || this.opening !== null || AskController.state?.s !== "ready") return;
    this.chatLog = window.log;
    this.stopping = false;
    const opening = (this.opening = this.openChat());
    const chat = await opening.catch(() => null);
    // Cleared, or asked already
    if (this.opening !== opening || this.busy) return;
    this.chat = chat;
    if (chat === null) this.opening = null;
    else await chat.warmUp();
  }

  private async submit(text: string) {
    const question = text.trim();
    if (question === "" || this.busy) return;
    // The model is told about the log once, when a chat starts
    if (this.chatLog !== window.log) this.reset();
    this.busy = true;
    this.stopping = false;
    this.noteFiles("");
    const cleared = this.cleared;
    this.SEND.textContent = "Stop";
    this.INPUT.value = "";
    const answer = el("div", "ask-answer");
    const waiting = AskController.warm ? "Thinking…" : "Starting the model… (only the first question takes this long)";
    const body = el("p", "ask-text ask-waiting", waiting);
    answer.append(body);
    this.MESSAGES.append(el("div", "ask-question", question), answer);
    this.scroll();
    try {
      this.opening ??= this.openChat();
      this.chat ??= await this.opening;
      const result = await this.chat.ask(question, (update) => {
        const last = update.lookups[update.lookups.length - 1];
        body.classList.toggle("ask-waiting", update.text === "");
        body.textContent =
          update.text !== ""
            ? update.text
            : update.thinking
            ? "Thinking…"
            : last !== undefined
            ? last.label + "…"
            : waiting;
        this.scroll();
      });
      body.classList.remove("ask-waiting");
      if (result.cancelled) body.textContent = (result.text + " (stopped)").trim();
      else
        this.showText(
          body,
          result.text,
          result.lookups.some(
            (l) => !/^(search_(ftc|guide|wikipedia|files)|calculate|check_(code|answer))$/.test(l.name)
          )
        );
      this.showLookups(answer, result);
    } catch (error) {
      if (this.chat === null) this.opening = null;
      body.className = "ask-text ask-bad";
      body.textContent = error instanceof Error ? error.message : String(error);
    }
    if (this.cleared !== cleared) {
      this.chat = null;
      this.opening = null;
      this.send({ t: "forget" });
    }
    this.activeId = null;
    this.busy = false;
    this.SEND.textContent = "Ask";
    this.scroll();
  }

  /**
   * Shows an answer: code blocks, headings, bullets and **bold**, and (for answers from the log) times that move the
   * playhead. Built from text nodes, never HTML: the text isn't trusted.
   */
  private showText(target: HTMLElement, text: string, linkTimes: boolean) {
    target.replaceChildren();
    text.split(/```/).forEach((block, i) => {
      if (i % 2 === 1) {
        target.append(el("code", "ask-code", block.replace(/^[\w+#-]*\n/, "").trimEnd()));
        return;
      }
      const lines = block
        .replace(/^(\s*)[*-] +/gm, "$1• ")
        .replace(/^#{1,6} +(.*)$/gm, (_, title: string) => "**" + title.replace(/\*\*/g, "") + "**");
      for (const part of lines.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\b\d+(?:\.\d+)? s\b)/)) {
        if (/^\*\*[^*]+\*\*$/.test(part)) target.append(el("b", "", part.slice(2, -2)));
        else if (/^`[^`]+`$/.test(part)) target.append(el("code", "", part.slice(1, -1)));
        else if (linkTimes && /^\d+(\.\d+)? s$/.test(part)) target.append(this.timeLink(part));
        else target.append(part);
      }
    });
  }

  private timeLink(text: string): HTMLElement | string {
    const range = window.log.getTimestampRange();
    const logTime = parseFloat(text) - window.log.getTimestampDisplayOffset();
    if (window.log.getFieldCount() === 0 || logTime < range[0] || logTime > range[1]) return text;
    const jump = el("button", "ask-time", text);
    jump.title = "Go to this time";
    jump.addEventListener("click", () => window.selection.setSelectedTime(logTime));
    return jump;
  }

  private showLookups(answer: HTMLElement, update: AskUpdate) {
    if (update.lookups.length === 0) return;
    // Where a rules answer came from, in plain sight: the model can misread it
    const read = update.lookups
      .filter((l) => /^search_(ftc|wikipedia|files)$/.test(l.name) && l.ok)
      .flatMap((l) =>
        [...l.result.matchAll(/^\[([^\]\n]+)\] (.+)$/gm)].map(
          (m) => (m[1] === "Wikipedia" ? "Wikipedia: " : m[1] === "your file" ? "Your file: " : "") + m[2]
        )
      );
    if (read.length > 0) {
      const sources = el("ul", "ask-sources");
      [...new Set(read)].forEach((title) => sources.append(el("li", "", title)));
      answer.append(el("div", "ask-lookup", "It read:"), sources);
    }
    const details = el("details");
    details.append(el("summary", "", "Looked up"));
    for (const lookup of update.lookups) {
      details.append(el("div", "ask-lookup", lookup.label), el("div", "ask-result", lookup.result));
    }
    answer.append(details);
  }

  private scroll() {
    this.MESSAGES.scrollTop = this.MESSAGES.scrollHeight;
  }

  saveState(): unknown {
    return null;
  }

  restoreState(): void {}

  refresh(): void {}

  newAssets(): void {}

  getActiveFields(): string[] {
    return [];
  }

  showTimeline(): boolean {
    return true;
  }

  getCommand(): unknown {
    return null;
  }
}
