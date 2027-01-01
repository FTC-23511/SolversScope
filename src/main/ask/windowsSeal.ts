// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Windows' seal for the Ask model. A running Windows program can't lock itself the way AskEngine.lockDown does on macOS,
 * so the model's process has to be born locked: an AppContainer with no capabilities (no network, no files but Windows'
 * own and the ones granted to it by name), not allowed to start programs, in a job that shuts it off from the clipboard
 * and desktop. Only the three pipes handed to it connect it to the rest of the computer.
 * startSealed() is called from outside (solversscopeSeal.ts); isSealed() from inside, before the model is read.
 */

/** The FFI module (koffi), loaded from the engine folder. */
type Koffi = any;

/** The container's name. Its ID (SID) is worked out from this, so file permissions granted to it stay good. */
const CONTAINER = "solversscope.ask";

const EXTENDED_STARTUPINFO_PRESENT = 0x80000;
const CREATE_UNICODE_ENVIRONMENT = 0x400;
const CREATE_SUSPENDED = 0x4;
const DETACHED_PROCESS = 0x8;
const STARTF_USESTDHANDLES = 0x100;
const HANDLE_FLAG_INHERIT = 1;
const ATTRIBUTE_HANDLE_LIST = 0x20002;
const ATTRIBUTE_SECURITY_CAPABILITIES = 0x20009;
const ATTRIBUTE_CHILD_PROCESS_POLICY = 0x2000e;
const CHILD_PROCESS_RESTRICTED = 1;
const JOB_EXTENDED_LIMITS = 9;
const JOB_UI_LIMITS = 4;
/** One process only, ended with the job, no crash dialog. */
const JOB_LIMIT_FLAGS = 0x8 | 0x400 | 0x2000;
/** No clipboard, desktop, other programs' windows, global names, display or system settings, or shutting down. */
const JOB_UI_ALL = 0xff;
const TOKEN_QUERY = 8;
const TOKEN_IS_APP_CONTAINER = 29;
const TOKEN_CAPABILITIES = 30;

function api(koffi: Koffi) {
  const kernel = koffi.load("kernel32.dll");
  const advapi = koffi.load("advapi32.dll");
  const userenv = koffi.load("userenv.dll");
  const k = (result: string, name: string, args: string[]) => kernel.func("__stdcall", name, result, args);
  const a = (result: string, name: string, args: string[]) => advapi.func("__stdcall", name, result, args);
  return {
    GetLastError: k("uint32_t", "GetLastError", []),
    CreatePipe: k("int", "CreatePipe", ["void *", "void *", "void *", "uint32_t"]),
    SetHandleInformation: k("int", "SetHandleInformation", ["void *", "uint32_t", "uint32_t"]),
    CloseHandle: k("int", "CloseHandle", ["void *"]),
    ReadFile: k("int", "ReadFile", ["void *", "void *", "uint32_t", "void *", "void *"]),
    WriteFile: k("int", "WriteFile", ["void *", "void *", "uint32_t", "void *", "void *"]),
    InitializeProcThreadAttributeList: k("int", "InitializeProcThreadAttributeList", [
      "void *",
      "uint32_t",
      "uint32_t",
      "void *"
    ]),
    UpdateProcThreadAttribute: k("int", "UpdateProcThreadAttribute", [
      "void *",
      "uint32_t",
      "uintptr_t",
      "void *",
      "size_t",
      "void *",
      "void *"
    ]),
    CreateProcessW: k("int", "CreateProcessW", [
      "str16",
      "void *",
      "void *",
      "void *",
      "int",
      "uint32_t",
      "void *",
      "str16",
      "void *",
      "void *"
    ]),
    CreateJobObjectW: k("void *", "CreateJobObjectW", ["void *", "void *"]),
    SetInformationJobObject: k("int", "SetInformationJobObject", ["void *", "int", "void *", "uint32_t"]),
    AssignProcessToJobObject: k("int", "AssignProcessToJobObject", ["void *", "void *"]),
    ResumeThread: k("uint32_t", "ResumeThread", ["void *"]),
    TerminateProcess: k("int", "TerminateProcess", ["void *", "uint32_t"]),
    WaitForSingleObject: k("uint32_t", "WaitForSingleObject", ["void *", "uint32_t"]),
    GetExitCodeProcess: k("int", "GetExitCodeProcess", ["void *", "void *"]),
    GetCurrentProcess: k("void *", "GetCurrentProcess", []),
    OpenProcessToken: a("int", "OpenProcessToken", ["void *", "uint32_t", "void *"]),
    GetTokenInformation: a("int", "GetTokenInformation", ["void *", "int", "void *", "uint32_t", "void *"]),
    ConvertSidToStringSidW: a("int", "ConvertSidToStringSidW", ["void *", "void *"]),
    CreateProfile: userenv.func("__stdcall", "CreateAppContainerProfile", "int", [
      "str16",
      "str16",
      "str16",
      "void *",
      "uint32_t",
      "void *"
    ]),
    DeriveSid: userenv.func("__stdcall", "DeriveAppContainerSidFromAppContainerName", "int", ["str16", "void *"])
  };
}

/**
 * Windows only starts a program in a container it has on record, so it is recorded once (it says it exists after that).
 * The record comes with a folder of the container's own, which sealedModel.ts makes read-only.
 */
export function registerContainer(koffi: Koffi) {
  const out = koffi.alloc("void *", 1);
  const result: number = api(koffi).CreateProfile(CONTAINER, "SolversScope", "SolversScope", null, 0, out);
  if (result !== 0 && result >>> 0 !== 0x800700b7) throw new Error("Windows couldn't make the sealed container.");
}

/** The folder Windows made for the container. */
export function containerFolder(): string {
  return process.env.LOCALAPPDATA + "\\Packages\\" + CONTAINER;
}

/** The container's SID, as a pointer and as the "S-1-15-2-…" text file permissions are granted to. */
export function containerSid(koffi: Koffi): { sid: bigint; text: string } {
  const win = api(koffi);
  const out = koffi.alloc("void *", 1);
  if (win.DeriveSid(CONTAINER, out) !== 0) throw new Error("Windows couldn't make the sealed container.");
  const sid: bigint = koffi.decode(out, "void *");
  const textOut = koffi.alloc("void *", 1);
  if (!win.ConvertSidToStringSidW(sid, textOut)) throw new Error("Windows couldn't name the sealed container.");
  return { sid, text: koffi.decode(koffi.decode(textOut, "void *"), "char16_t", -1) };
}

/** Whether this process is inside an AppContainer that has no capabilities at all (so: no network). */
export function isSealed(koffi: Koffi): boolean {
  const win = api(koffi);
  const tokenOut = koffi.alloc("void *", 1);
  if (!win.OpenProcessToken(win.GetCurrentProcess(), TOKEN_QUERY, tokenOut)) return false;
  const token = koffi.decode(tokenOut, "void *");
  const size = Buffer.alloc(4);
  const ask = (what: number) => {
    const data = Buffer.alloc(4096);
    return win.GetTokenInformation(token, what, data, data.length, size) ? data.readUInt32LE(0) : null;
  };
  const inContainer = ask(TOKEN_IS_APP_CONTAINER);
  const capabilities = ask(TOKEN_CAPABILITIES);
  win.CloseHandle(token);
  return inContainer !== null && inContainer !== 0 && capabilities === 0;
}

export interface Sealed {
  write(text: string): void;
  kill(): void;
}

/**
 * Starts `exe` sealed. `onOutput` gets what it prints, `onExit` its exit code and the end of what it printed as errors.
 * Throws if Windows refuses any part of the seal: nothing is ever started with less.
 */
export function startSealed(
  koffi: Koffi,
  exe: string,
  args: string[],
  cwd: string,
  env: { [name: string]: string },
  onOutput: (text: Buffer) => void,
  onExit: (code: number, errors: string) => void
): Sealed {
  const win = api(koffi);
  const check = (ok: unknown, what: string) => {
    if (!ok) throw new Error("Windows couldn't seal the model off (" + what + ", " + win.GetLastError() + ").");
  };
  const bytes = (length: number) => koffi.alloc("uint8_t", length);
  const put = (at: bigint, offset: number, type: string, value: unknown) => koffi.encode(at, offset, type, value);

  // The three pipes: only the child's ends can be inherited
  const inherit = bytes(24);
  put(inherit, 0, "uint32_t", 24);
  put(inherit, 16, "int", 1);
  const pipe = (childReads: boolean) => {
    const read = koffi.alloc("void *", 1);
    const write = koffi.alloc("void *", 1);
    check(win.CreatePipe(read, write, inherit, 1 << 20), "pipe");
    const ends = { read: koffi.decode(read, "void *"), write: koffi.decode(write, "void *") };
    const ours = childReads ? ends.write : ends.read;
    check(win.SetHandleInformation(ours, HANDLE_FLAG_INHERIT, 0), "pipe");
    return { ours, theirs: childReads ? ends.read : ends.write };
  };
  const stdin = pipe(true);
  const stdout = pipe(false);
  const stderr = pipe(false);

  const size = koffi.alloc("size_t", 1);
  win.InitializeProcThreadAttributeList(null, 3, 0, size);
  const attributes = bytes(Number(koffi.decode(size, "size_t")));
  check(win.InitializeProcThreadAttributeList(attributes, 3, 0, size), "attributes");
  const attribute = (name: number, value: bigint, length: number) =>
    check(win.UpdateProcThreadAttribute(attributes, 0, name, value, length, null, null), "attribute " + name);

  const capabilities = bytes(24);
  put(capabilities, 0, "void *", containerSid(koffi).sid);
  attribute(ATTRIBUTE_SECURITY_CAPABILITIES, capabilities, 24);
  const handles = koffi.alloc("void *", 3);
  [stdin, stdout, stderr].forEach((p, i) => put(handles, i * 8, "void *", p.theirs));
  attribute(ATTRIBUTE_HANDLE_LIST, handles, 24);
  const policy = koffi.alloc("uint32_t", 1);
  put(policy, 0, "uint32_t", CHILD_PROCESS_RESTRICTED);
  attribute(ATTRIBUTE_CHILD_PROCESS_POLICY, policy, 4);

  const startup = bytes(112);
  put(startup, 0, "uint32_t", 112);
  put(startup, 60, "uint32_t", STARTF_USESTDHANDLES);
  put(startup, 80, "void *", stdin.theirs);
  put(startup, 88, "void *", stdout.theirs);
  put(startup, 96, "void *", stderr.theirs);
  put(startup, 104, "void *", attributes);

  const quote = (text: string) => '"' + text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1") + '"';
  const commandLine = Buffer.from([exe, ...args].map(quote).join(" ") + "\0", "utf16le");
  const environment = Buffer.from(
    Object.entries(env)
      .map(([name, value]) => name + "=" + value + "\0")
      .sort()
      .join("") + "\0",
    "utf16le"
  );
  const info = bytes(24);
  const flags = EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED | DETACHED_PROCESS;
  check(win.CreateProcessW(exe, commandLine, null, null, 1, flags, environment, cwd, startup, info), "start");
  const process = koffi.decode(info, 0, "void *");
  const thread = koffi.decode(info, 8, "void *");
  [stdin, stdout, stderr].forEach((p) => win.CloseHandle(p.theirs));

  // Still suspended: it gets the job's limits before it runs its first instruction
  const job = win.CreateJobObjectW(null, null);
  const limits = bytes(144);
  put(limits, 16, "uint32_t", JOB_LIMIT_FLAGS);
  put(limits, 40, "uint32_t", 1);
  const ui = koffi.alloc("uint32_t", 1);
  put(ui, 0, "uint32_t", JOB_UI_ALL);
  if (
    job === null ||
    !win.SetInformationJobObject(job, JOB_EXTENDED_LIMITS, limits, 144) ||
    !win.SetInformationJobObject(job, JOB_UI_LIMITS, ui, 4) ||
    !win.AssignProcessToJobObject(job, process)
  ) {
    win.TerminateProcess(process, 1);
    check(false, "job");
  }
  win.ResumeThread(thread);
  win.CloseHandle(thread);

  let errors = "";
  let open = 2;
  const ended = () => {
    if (--open > 0) return;
    win.WaitForSingleObject(process, 5000);
    const code = koffi.alloc("uint32_t", 1);
    win.GetExitCodeProcess(process, code);
    onExit(koffi.decode(code, "uint32_t"), errors);
    [process, job, stdin.ours, stdout.ours, stderr.ours].forEach((handle) => win.CloseHandle(handle));
  };
  const read = (handle: bigint, take: (data: Buffer) => void) => {
    const buffer = bytes(65536);
    const count = koffi.alloc("uint32_t", 1);
    const next = () =>
      win.ReadFile.async(handle, buffer, 65536, count, null, (error: unknown, ok: number) => {
        const length = error || !ok ? 0 : koffi.decode(count, "uint32_t");
        if (length === 0) return ended();
        // A copy: koffi.view works in Node, but Electron refuses buffers over outside memory and the relay would end here
        take(Buffer.from(koffi.decode(buffer, "uint8_t", length)));
        next();
      });
    next();
  };
  read(stdout.ours, onOutput);
  read(stderr.ours, (data) => (errors = (errors + data.toString()).slice(-2000)));

  return {
    write(text: string) {
      const data = Buffer.from(text, "utf-8");
      const written = koffi.alloc("uint32_t", 1);
      win.WriteFile(stdin.ours, data, data.length, written, null);
    },
    kill() {
      win.TerminateProcess(process, 1);
    }
  };
}
