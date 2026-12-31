// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Linux: seals the Ask model's process, in two steps that the kernel enforces and that can't be undone.
 * 1. confine(): Landlock. The process gives up every file but the engine, the model and the system's libraries, then
 *    starts itself again in place. Landlock only covers the thread that asks for it and what that thread starts, so the
 *    restart is what makes it cover every thread, from the first instruction on.
 * 2. shutForGood(): seccomp, for all threads, after the engine's libraries are loaded and before the model is read. Only
 *    the system calls on a short list are left: no sockets, programs, writing to files, other processes or new seals.
 * isConfined() checks the first step. Needs Linux 5.13 or newer with Landlock on. test/ask/askSandboxLinux.ts tries to
 * break out. What neither step hides: whether a path exists and how big it is (never what is in it, or a folder's list).
 */

import fs from "fs";

/** The FFI module (koffi). */
type Koffi = any;

const PR_SET_PDEATHSIG = 1;
const PR_SET_DUMPABLE = 4;
const PR_SET_NAME = 15;
const PR_GET_NAME = 16;
const PR_SET_NO_NEW_PRIVS = 38;
const PR_SET_VMA = 0x53564d41;

const LANDLOCK_CREATE_RULESET = 444;
const LANDLOCK_ADD_RULE = 445;
const LANDLOCK_RESTRICT_SELF = 446;
const CLOSE_RANGE = 436;
const SECCOMP = 317;

const EXECUTE = 1 << 0;
const READ_FILE = 1 << 2;
const READ_DIR = 1 << 3;

/** Set in the environment of the restarted process, so it doesn't restart again. It proves nothing: isConfined() does. */
const RESTARTED = "SOLVERSSCOPE_CONFINED";

/** The system's own libraries and what the engine reads to choose the code for this processor. */
const SYSTEM = [
  "/lib",
  "/lib64",
  "/usr/lib",
  "/usr/lib64",
  "/etc/ld.so.cache",
  "/dev/null",
  "/dev/urandom",
  "/proc/cpuinfo",
  "/proc/meminfo",
  "/sys/devices/system"
];
const LOADER = "/lib64/ld-linux-x86-64.so.2";

function prctl(koffi: Koffi, option: number, value: number): boolean {
  const call = koffi
    .load("libc.so.6")
    .func("prctl", "int", ["int", "unsigned long", "unsigned long", "unsigned long", "unsigned long"]);
  return call(option, value, 0, 0, 0) === 0;
}

export const isRestarted = () => process.env[RESTARTED] === "1";

/** Step 1. Restarts this program confined, so it only returns by throwing. */
export function confine(koffi: Koffi, readable: string[]): never {
  const call = koffi.load("libc.so.6").func("syscall", "long", ["long", "void *", "size_t", "uint32_t", "uint32_t"]);
  const version = Number(call(LANDLOCK_CREATE_RULESET, null, 0, 1, 0));
  if (version < 1) {
    throw new Error(
      "Ask can't be sealed off on this computer, so it doesn't run here. It needs Linux 5.13 or newer with Landlock turned on."
    );
  }

  // Everything this kernel's Landlock can refuse: files, TCP (4), and other programs' signals and private sockets (6)
  const rights = version >= 5 ? 16 : version >= 3 ? 15 : version >= 2 ? 14 : 13;
  const everything = Buffer.alloc(version >= 6 ? 24 : version >= 4 ? 16 : 8);
  everything.writeBigUInt64LE((1n << BigInt(rights)) - 1n, 0);
  if (version >= 4) everything.writeBigUInt64LE(3n, 8);
  if (version >= 6) everything.writeBigUInt64LE(3n, 16);
  const rules = Number(call(LANDLOCK_CREATE_RULESET, everything, everything.length, 0, 0));
  if (rules < 0) throw new Error("Ask couldn't be sealed off (rules), so it doesn't run.");

  const addRule = koffi.load("libc.so.6").func("syscall", "long", ["long", "int", "int", "void *", "uint32_t"]);
  const allow = (file: string, also = 0) => {
    // O_PATH: a handle to the place, not its contents
    const handle = fs.openSync(file, 0x200000 | 0x80000);
    const rule = Buffer.alloc(12);
    rule.writeBigUInt64LE(BigInt(READ_FILE | also | (fs.fstatSync(handle).isDirectory() ? READ_DIR : 0)), 0);
    rule.writeInt32LE(handle, 8);
    const added = Number(addRule(LANDLOCK_ADD_RULE, rules, 1, rule, 0));
    fs.closeSync(handle);
    if (added !== 0) throw new Error("Ask couldn't be sealed off (" + file + "), so it doesn't run.");
  };
  SYSTEM.filter((file) => fs.existsSync(file)).forEach((file) => allow(file));
  readable.forEach((file) => allow(file));
  // Only for the restart below: step 2 refuses starting any program
  allow(process.execPath, EXECUTE);
  allow(LOADER, EXECUTE);

  const restrict = koffi.load("libc.so.6").func("syscall", "long", ["long", "int", "uint32_t"]);
  if (!prctl(koffi, PR_SET_NO_NEW_PRIVS, 1) || Number(restrict(LANDLOCK_RESTRICT_SELF, rules, 0)) !== 0)
    throw new Error("Ask couldn't be sealed off, so it doesn't run.");

  // When the app's side ends, the kernel ends this at once (9: kill), even in the middle of a long question
  prctl(koffi, PR_SET_PDEATHSIG, 9);

  // Nothing open here goes along but input, output and errors (4: close when the program is replaced)
  const closeRange = koffi.load("libc.so.6").func("syscall", "long", ["long", "uint32_t", "uint32_t", "uint32_t"]);
  if (Number(closeRange(CLOSE_RANGE, 3, 0xffffffff, 4)) !== 0)
    throw new Error("Ask couldn't be sealed off (open files), so it doesn't run.");
  if (!setFilter(koffi, early(), false)) throw new Error("Ask couldn't be sealed off (calls), so it doesn't run.");
  // Node reads the system's encryption settings as it starts, which is refused now, and it needs none.
  // Without the second option a signal would open its debugger
  const options = [...process.execArgv, "--openssl-config=/dev/null", "--disable-sigusr1"];
  const restart = (process as unknown as { execve(file: string, args: string[], env: object): never }).execve;
  return restart.call(process, process.execPath, [process.execPath, ...options, ...process.argv.slice(1)], {
    [RESTARTED]: "1"
  });
}

/** Whether step 1 is really in force: files every program can normally read must be refused, by Landlock's own answer. */
export function isConfined(): boolean {
  const refused = (attempt: () => unknown) => {
    try {
      attempt();
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EACCES";
    }
  };
  return (
    refused(() => fs.closeSync(fs.openSync("/etc/passwd", "r"))) &&
    refused(() => fs.readdirSync("/")) &&
    refused(() => fs.readdirSync("/proc")) &&
    refused(() => fs.readdirSync("/tmp"))
  );
}

// ---------------------------------------------------------------------------------------------- Step 2: seccomp

const LOAD = 0x20; // a 32-bit piece of the call's description
const EQUAL = 0x15;
const AT_LEAST = 0x35;
const HAS_ANY = 0x45;
const ANSWER = 0x06;

const ALLOW = 0x7fff0000;
const REFUSE = 0x00050000 | 1; // "not permitted"
const MISSING = 0x00050000 | 38; // "no such call": the C library then uses an older one that can be checked
const END = 0x80000000;

const X86_64 = 0xc000003e;
/** Where argument `n` is (its low half; all the arguments checked here are 32-bit ones). */
const argument = (n: number) => 16 + 8 * n;

/** Calls that only touch this process's own memory, threads, clock and the files it already has open. */
const ALLOWED = [
  0, // read
  1, // write
  3, // close
  5, // fstat
  7, // poll
  8, // lseek
  9, // mmap
  10, // mprotect
  11, // munmap
  12, // brk
  13, // rt_sigaction
  14, // rt_sigprocmask
  15, // rt_sigreturn
  17, // pread64
  19, // readv
  20, // writev
  24, // sched_yield
  25, // mremap
  27, // mincore
  28, // madvise
  35, // nanosleep
  39, // getpid
  60, // exit
  63, // uname
  74, // fsync (the process doesn't end without it)
  96, // gettimeofday
  97, // getrlimit
  98, // getrusage
  99, // sysinfo
  102, // getuid
  104, // getgid
  107, // geteuid
  108, // getegid
  131, // sigaltstack
  186, // gettid
  202, // futex
  204, // sched_getaffinity
  217, // getdents64
  218, // set_tid_address
  219, // restart_syscall
  221, // fadvise64
  228, // clock_gettime
  229, // clock_getres
  230, // clock_nanosleep
  231, // exit_group
  232, // epoll_wait
  233, // epoll_ctl
  273, // set_robust_list
  281, // epoll_pwait
  290, // eventfd2
  291, // epoll_create1
  309, // getcpu
  318, // getrandom
  324, // membarrier
  329, // pkey_mprotect
  330, // pkey_alloc
  331, // pkey_free
  334 // rseq
];

/** Writes one seccomp program. `on` answers one call, `add` is a bare instruction. */
function build(
  write: (
    add: (operation: number, value: number, yes?: number, no?: number) => void,
    on: (number: number, check: () => void) => void
  ) => void
): Buffer {
  const code: [operation: number, value: number, yes: number, no: number][] = [];
  const add = (operation: number, value: number, yes = 0, no = 0) => code.push([operation, value, yes, no]);
  /** If the call is `number`, `check` answers it. */
  const on = (number: number, check: () => void) => {
    const at = code.length;
    add(EQUAL, number);
    check();
    code[at][3] = code.length - at - 1;
  };
  add(LOAD, 4);
  add(EQUAL, X86_64, 1, 0);
  add(ANSWER, END);
  add(LOAD, 0);
  // The same calls under other numbers (x32)
  add(AT_LEAST, 0x40000000, 0, 1);
  add(ANSWER, END);

  write(add, on);

  const program = Buffer.alloc(code.length * 8);
  code.forEach(([operation, value, yes, no], i) => {
    program.writeUInt16LE(operation, i * 8);
    program.writeUInt8(yes, i * 8 + 2);
    program.writeUInt8(no, i * 8 + 3);
    program.writeUInt32LE(value, i * 8 + 4);
  });
  return program;
}

/**
 * For the restart in step 1. Node opens an io_uring as it starts, and what is put in one isn't checked by seccomp, so there
 * must never be one. (Told it doesn't exist, Node does without.) Nothing here needs sockets or other processes either.
 */
const early = () =>
  build((add, on) => {
    for (const number of [425, 426, 427]) on(number, () => add(ANSWER, MISSING));
    // socket, connect, bind, listen, socketpair, ptrace, process_vm_readv, process_vm_writev, unshare, setns, bpf
    for (const number of [41, 42, 49, 50, 53, 101, 310, 311, 272, 308, 321]) on(number, () => add(ANSWER, REFUSE));
    add(ANSWER, ALLOW);
  });

/** For step 2: every call that isn't let through here is refused. */
const final = (pid: number) =>
  build((add, on) => {
    /** Lets the call through only if this argument is one of these. */
    const oneOf = (n: number, values: number[]) => () => {
      add(LOAD, argument(n));
      values.forEach((value, i) => add(EQUAL, value, values.length - i, 0));
      add(ANSWER, REFUSE);
      add(ANSWER, ALLOW);
    };
    // Opening: never to write, make or empty a file (O_WRONLY, O_RDWR, O_CREAT, O_TRUNC). Landlock decides which to read
    on(257, () => {
      add(LOAD, argument(2));
      add(HAS_ANY, 0o1 | 0o2 | 0o100 | 0o1000, 0, 1);
      add(ANSWER, REFUSE);
      add(ANSWER, ALLOW);
    });
    // New threads, not new processes (CLONE_THREAD)
    on(56, () => {
      add(LOAD, argument(0));
      add(HAS_ANY, 0x10000, 1, 0);
      add(ANSWER, REFUSE);
      add(ANSWER, ALLOW);
    });
    on(435, () => add(ANSWER, MISSING)); // clone3: its flags can't be checked
    on(332, () => add(ANSWER, MISSING)); // statx
    on(262, oneOf(3, [0x1000])); // newfstatat: how older C libraries ask about an open file (AT_EMPTY_PATH)
    on(234, oneOf(0, [pid])); // tgkill: only this process
    on(72, oneOf(1, [1, 2, 3, 4, 1030])); // fcntl: copying a handle and its flags
    on(16, oneOf(1, [0x5421, 0x5450, 0x5451, 0x5401, 0x802c542a])); // ioctl: FIONBIO, FIONCLEX, FIOCLEX, and reading a terminal's settings (TCGETS, TCGETS2)
    on(157, oneOf(0, [PR_SET_NAME, PR_GET_NAME, PR_SET_VMA])); // prctl: names of threads and memory
    on(302, () => {
      // prlimit64: this process's limits, only to read them (no new ones: both halves of the address are 0)
      add(LOAD, argument(0));
      add(EQUAL, 0, 0, 4);
      add(LOAD, argument(2));
      add(EQUAL, 0, 0, 2);
      add(LOAD, argument(2) + 4);
      add(EQUAL, 0, 1, 0);
      add(ANSWER, REFUSE);
      add(ANSWER, ALLOW);
    });
    for (const number of ALLOWED) on(number, () => add(ANSWER, ALLOW));
    add(ANSWER, REFUSE);
  });

/** Gives the kernel a seccomp program for this thread, or for all of them. */
function setFilter(koffi: Koffi, code: Buffer, allThreads: boolean): boolean {
  const program = koffi.struct({ length: "uint16_t", code: "void *" });
  const seccomp = koffi
    .load("libc.so.6")
    .func("syscall", "long", ["long", "unsigned int", "unsigned int", koffi.pointer(program)]);
  return Number(seccomp(SECCOMP, 1, allThreads ? 1 : 0, { length: code.length / 8, code })) === 0;
}

/** Step 2, for every thread at once. False if the kernel didn't do it. */
export function shutForGood(koffi: Koffi): boolean {
  // Other programs can't look into this one, and a crash leaves no copy of the chat behind
  if (!prctl(koffi, PR_SET_DUMPABLE, 0) || !prctl(koffi, PR_SET_NO_NEW_PRIVS, 1)) return false;
  if (!setFilter(koffi, final(process.pid), true)) return false;
  // It must already be refusing: a handle that no longer opens for writing
  try {
    fs.closeSync(fs.openSync("/dev/null", "r+"));
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
