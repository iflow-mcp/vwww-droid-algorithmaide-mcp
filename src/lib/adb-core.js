import { execFileSync } from "node:child_process";

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function adbArgs(serial, args) {
  return serial ? ["-s", serial, ...args] : args;
}

export function runAdb(serial, args, opts = {}) {
  return execFileSync("adb", adbArgs(serial, args), {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...opts
  }).trim();
}

export function runRoot(serial, command, options = {}) {
  const preferFullRoot = options.preferFullRoot !== false;
  const commands = preferFullRoot
    ? [
        ["shell", `su 0 sh -c ${shellQuote(command)}`],
        ["shell", `su -c ${shellQuote(command)}`]
      ]
    : [["shell", `su -c ${shellQuote(command)}`]];

  let lastError = null;
  for (const args of commands) {
    try {
      return runAdb(serial, args, options.execOptions);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export function planRootCommand(command, options = {}) {
  if (options.preferFullRoot === false) {
    return `adb shell su -c ${shellQuote(command)}`;
  }
  return `adb shell su 0 sh -c ${shellQuote(command)} (fallback: su -c)`;
}

export function runSu(serial, command) {
  return runRoot(serial, command);
}

export { shellQuote };
