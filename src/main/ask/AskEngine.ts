// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Runs the Ask tab's language model on this computer: text in, text out. It calls llama.cpp's core libraries directly
 * (tools/ask/fetchEngine.mjs says which files and why only those), and has no way to open files, run programs or use the
 * network on the model's behalf. The whole process also gives those up for good before the model is read (lockDown),
 * and it refuses to run where that isn't possible. No Electron here, so test/ask can run it with plain Node.
 */

import fs from "fs";
import path from "path";
import { isConfined, shutForGood } from "./linuxSeal";
import { isSealed } from "./windowsSeal";

/** Matches llama.h of the llama.cpp release named in tools/ask/fetchEngine.mjs (v1.0.0). Check both when updating it. */
const MODEL_PARAMS = {
  devices: "void *",
  tensor_buft_overrides: "void *",
  n_gpu_layers: "int32_t",
  split_mode: "int32_t",
  load_mode: "int32_t",
  lazy_mode: "int32_t",
  main_gpu: "int32_t",
  tensor_split: "void *",
  progress_callback: "void *",
  progress_callback_user_data: "void *",
  kv_overrides: "void *",
  vocab_only: "bool",
  check_tensors: "bool",
  use_extra_bufts: "bool",
  no_host: "bool",
  no_alloc: "bool",
  load_mtp: "bool"
};
const CONTEXT_PARAMS = {
  n_ctx: "uint32_t",
  n_batch: "uint32_t",
  n_ubatch: "uint32_t",
  n_seq_max: "uint32_t",
  n_rs_seq: "uint32_t",
  n_outputs_max: "uint32_t",
  n_outputs_max_per_seq: "uint32_t",
  n_threads: "int32_t",
  n_threads_batch: "int32_t",
  ctx_type: "int32_t",
  rope_scaling_type: "int32_t",
  pooling_type: "int32_t",
  attention_type: "int32_t",
  flash_attn_type: "int32_t",
  rope_freq_base: "float",
  rope_freq_scale: "float",
  yarn_ext_factor: "float",
  yarn_attn_factor: "float",
  yarn_beta_fast: "float",
  yarn_beta_slow: "float",
  yarn_orig_ctx: "uint32_t",
  cb_eval: "void *",
  cb_eval_user_data: "void *",
  type_k: "int32_t",
  type_v: "int32_t",
  moe_cache_size: "size_t",
  moe_cache_cpu_share: "float",
  abort_callback: "void *",
  abort_callback_data: "void *",
  embeddings: "bool",
  offload_kqv: "bool",
  no_perf: "bool",
  op_offload: "bool",
  swa_full: "bool",
  kv_unified: "bool",
  samplers: "void *",
  n_samplers: "size_t",
  ctx_other: "void *"
};
const BATCH = {
  n_tokens: "int32_t",
  token: "int32_t *",
  embd: "void *",
  pos: "void *",
  n_seq_id: "void *",
  seq_id: "void *",
  logits: "void *"
};

const BATCH_TOKENS = 512;
/** A prompt must leave at least this much room for the answer. */
const ANSWER_ROOM = 1024;

/** The FFI module (koffi), loaded from the engine folder. */
type Native = any;
type NativeFn = (...args: unknown[]) => any;

export interface GenerateResult {
  text: string;
  promptTokens: number;
  newTokens: number;
  /** "stop" = the model finished, "length" = it ran out of room, "cancelled" = stopped by the user. */
  reason: "stop" | "length" | "cancelled";
}

/**
 * macOS: gives up everything this process doesn't need to run the model, for good: the kernel enforces it and it can't be
 * undone. Whatever isn't listed is refused: network (this computer's own addresses too), other programs, other apps and
 * system services, the clipboard, writing any file, and reading any file but the engine, the model and macOS itself.
 * test/ask/askSandbox.ts tries to break out.
 */
function lockDown(koffi: Native, readable: string[]): boolean {
  // Windows can't lock a running process: it was started inside the seal (windowsSeal.ts), which this checks
  if (process.platform === "win32") return isSealed(koffi);
  // Linux: it was restarted confined (linuxSeal.ts), and the rest is taken away just before the model is read
  if (process.platform === "linux") return isConfined();
  if (process.platform !== "darwin") return false;
  const quote = (p: string) => JSON.stringify(fs.realpathSync(p).replace(/^\/System\/Volumes\/Data(?=\/)/, ""));
  const profile = [
    "(version 1)",
    "(deny default)",
    // The engine, the model, and the parts of macOS that the graphics driver loads
    '(allow file-read* (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share") (literal "/")',
    '  (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom")',
    ...readable.map((p) => "  (subpath " + quote(p) + ")"),
    // The graphics framework looks up the program it runs in
    "  (literal " + quote(path.dirname(process.execPath)) + ") (literal " + quote(process.execPath) + ")",
    ")",
    // The same disk again under another name
    '(deny file-read* (subpath "/System/Volumes"))',
    // The graphics chip: its driver, and the service that compiles its programs
    '(allow iokit-open (iokit-user-client-class "AGXDeviceUserClient") (iokit-user-client-class "IOSurfaceRootUserClient"))',
    '(allow mach-lookup (global-name "com.apple.MTLCompilerService"))',
    "(allow sysctl-read)",
    "(allow signal (target self))"
  ].join("\n");
  const init: NativeFn = koffi
    .load("/usr/lib/libSystem.B.dylib")
    .func("sandbox_init", "int", ["str", "uint64_t", "void *"]);
  const error = Buffer.alloc(8);
  return init(profile, 0, error) === 0;
}

export default class AskEngine {
  /** Whether the operating system itself is blocking network, programs and files. */
  readonly locked: boolean;
  private fn: { [name: string]: NativeFn } = {};
  private vocab: unknown;
  private context: unknown = null;
  private memory: unknown;
  private sampler: unknown;
  /** What the model has already read, so a follow-up only reads the new part. */
  private seen: number[] = [];

  constructor(
    engineFolder: string,
    modelPath: string,
    private contextTokens: number,
    onlyProcessor = false
  ) {
    // Without this, llama.cpp's crash handler would start a debugger
    process.env.GGML_NO_BACKTRACE = "1";

    const holder = { exports: {} as Native };
    process.dlopen(holder, path.join(engineFolder, "koffi.node"));
    const koffi = holder.exports;
    // Building the model's graph needs more stack than koffi gives a call by default
    koffi.config({ ...koffi.config(), sync_stack_size: 8 * 1024 * 1024 });
    this.locked = lockDown(koffi, [engineFolder, modelPath]);
    // No lock, no model: never make an exception for a computer where it can't be locked
    if (!this.locked) throw new Error("Ask can't be locked down on this computer, so it doesn't run here.");

    const find = (pattern: RegExp) => {
      const name = fs.readdirSync(engineFolder).find((file) => pattern.test(file));
      if (name === undefined) throw new Error("The Ask engine is missing files. Reinstall SolversScope.");
      return path.join(engineFolder, name);
    };
    // In dependency order, so Windows finds each one already loaded
    koffi.load(find(/^(lib)?ggml-base\.(dll|dylib|so)$/));
    const ggml = koffi.load(find(/^(lib)?ggml\.([a-z]+\.)?v.*(dll|dylib|so)$/));
    const llama = koffi.load(find(/^(lib)?llama\.([a-z]+\.)?v.*(dll|dylib|so)$/));

    const modelParams = koffi.struct("llama_model_params", MODEL_PARAMS);
    const contextParams = koffi.struct("llama_context_params", CONTEXT_PARAMS);
    const batch = koffi.struct("llama_batch", BATCH);
    const samplerParams = koffi.struct("llama_sampler_chain_params", { no_perf: "bool" });
    const define = (name: string, result: unknown, args: unknown[]) => {
      this.fn[name] = llama.func(name, result, args);
    };
    define("llama_backend_init", "void", []);
    define("llama_model_default_params", modelParams, []);
    define("llama_context_default_params", contextParams, []);
    define("llama_model_load_from_file", "void *", ["str", modelParams]);
    define("llama_init_from_model", "void *", ["void *", contextParams]);
    define("llama_model_get_vocab", "void *", ["void *"]);
    define("llama_get_memory", "void *", ["void *"]);
    define("llama_memory_seq_rm", "bool", ["void *", "int32_t", "int32_t", "int32_t"]);
    define("llama_memory_clear", "void", ["void *", "bool"]);
    define("llama_tokenize", "int32_t", ["void *", "void *", "int32_t", "void *", "int32_t", "bool", "bool"]);
    define("llama_token_to_piece", "int32_t", ["void *", "int32_t", "void *", "int32_t", "int32_t", "bool"]);
    define("llama_vocab_is_eog", "bool", ["void *", "int32_t"]);
    define("llama_batch_get_one", batch, ["int32_t *", "int32_t"]);
    define("llama_decode", "int32_t", ["void *", batch]);
    define("llama_sampler_chain_default_params", samplerParams, []);
    define("llama_sampler_chain_init", "void *", [samplerParams]);
    define("llama_sampler_chain_add", "void", ["void *", "void *"]);
    define("llama_sampler_init_top_k", "void *", ["int32_t"]);
    define("llama_sampler_init_top_p", "void *", ["float", "size_t"]);
    define("llama_sampler_init_temp", "void *", ["float"]);
    define("llama_sampler_init_dist", "void *", ["uint32_t"]);
    define("llama_sampler_sample", "int32_t", ["void *", "void *", "int32_t"]);

    ggml.func("ggml_backend_load_all_from_path", "void", ["str"])(engineFolder);
    const f = this.fn;
    f.llama_backend_init();

    if (process.platform === "linux" && !shutForGood(koffi))
      throw new Error("Ask can't be locked down on this computer, so it doesn't run here.");
    const model = f.llama_model_load_from_file(modelPath, {
      ...f.llama_model_default_params(),
      n_gpu_layers: onlyProcessor ? 0 : -1
    });
    if (model === null) throw new Error("The model file couldn't be read. Remove it and set up Ask again.");
    this.vocab = f.llama_model_get_vocab(model);
    // Linux only has the processor: one thread per core is quickest (two per core is slower than llama.cpp's usual 4)
    const available = navigator.hardwareConcurrency;
    const threads = Math.max(Math.min(4, available), Math.min(10, Math.floor(available / 2)));
    this.context = f.llama_init_from_model(model, {
      ...f.llama_context_default_params(),
      ...(process.platform === "linux" ? { n_threads: threads, n_threads_batch: threads } : {}),
      n_ctx: contextTokens,
      n_batch: BATCH_TOKENS,
      n_ubatch: BATCH_TOKENS,
      no_perf: true,
      // Keeps the whole conversation in memory, so rewinding to a shared beginning works
      swa_full: true
    });
    if (this.context === null)
      throw new Error("Not enough memory to run the model. Close some programs and try again.");
    this.memory = f.llama_get_memory(this.context);

    // A low temperature: this answers questions about data, it doesn't write stories
    this.sampler = f.llama_sampler_chain_init(f.llama_sampler_chain_default_params());
    f.llama_sampler_chain_add(this.sampler, f.llama_sampler_init_top_k(40));
    f.llama_sampler_chain_add(this.sampler, f.llama_sampler_init_top_p(0.9, 1));
    f.llama_sampler_chain_add(this.sampler, f.llama_sampler_init_temp(0.2));
    f.llama_sampler_chain_add(this.sampler, f.llama_sampler_init_dist(23511));
  }

  private tokenize(text: string): number[] {
    const bytes = Buffer.from(text, "utf-8");
    const tokens = new Int32Array(bytes.length + 8);
    const count = this.fn.llama_tokenize(this.vocab, bytes, bytes.length, tokens, tokens.length, true, true);
    if (count < 0) throw new Error("Couldn't read the question.");
    return Array.from(tokens.subarray(0, count));
  }

  private async decode(tokens: number[]) {
    const array = Int32Array.from(tokens);
    const result = this.fn.llama_decode(this.context, this.fn.llama_batch_get_one(array, array.length));
    // Let a "stop" message in between steps
    await new Promise((resolve) => setImmediate(resolve));
    if (result !== 0 || array.length === 0) {
      this.fn.llama_memory_seq_rm(this.memory, -1, -1, -1);
      this.seen = [];
      throw new Error("The model stopped working (" + result + ").");
    }
    this.seen.push(...tokens);
  }

  /** Overwrites everything the model remembers of the chats so far. */
  forget() {
    this.fn.llama_memory_clear(this.memory, true);
    this.seen = [];
  }

  /** Continues `prompt` until the model ends its turn. `onText` gets each new piece as it is written. */
  async generate(
    prompt: string,
    maxTokens: number,
    onText: (piece: string) => void,
    cancelled: () => boolean
  ): Promise<GenerateResult> {
    const tokens = this.tokenize(prompt);
    if (tokens.length + ANSWER_ROOM > this.contextTokens) throw new Error("context-full");

    let shared = 0;
    while (shared < this.seen.length && shared < tokens.length - 1 && this.seen[shared] === tokens[shared]) shared++;
    if (shared < this.seen.length) {
      if (!this.fn.llama_memory_seq_rm(this.memory, 0, shared, -1)) {
        this.fn.llama_memory_seq_rm(this.memory, -1, -1, -1);
        shared = 0;
      }
      this.seen.length = shared;
    }

    const result: GenerateResult = { text: "", promptTokens: tokens.length, newTokens: 0, reason: "length" };
    for (let i = shared; i < tokens.length; i += BATCH_TOKENS) {
      if (cancelled()) return { ...result, reason: "cancelled" };
      await this.decode(tokens.slice(i, i + BATCH_TOKENS));
    }

    const limit = Math.min(maxTokens, this.contextTokens - tokens.length - 1);
    const decoder = new TextDecoder();
    const piece = Buffer.alloc(256);
    while (result.newTokens < limit) {
      if (cancelled()) return { ...result, reason: "cancelled" };
      const token: number = this.fn.llama_sampler_sample(this.sampler, this.context, -1);
      if (this.fn.llama_vocab_is_eog(this.vocab, token)) return { ...result, reason: "stop" };
      const length = this.fn.llama_token_to_piece(this.vocab, token, piece, piece.length, 0, true);
      const text = decoder.decode(piece.subarray(0, Math.max(0, length)), { stream: true });
      result.newTokens++;
      result.text += text;
      if (text !== "") onText(text);
      // The model asked for a function's result: the caller runs it and continues
      if (result.text.endsWith("</tool_call>")) return { ...result, reason: "stop" };
      await this.decode([token]);
    }
    return result;
  }
}
