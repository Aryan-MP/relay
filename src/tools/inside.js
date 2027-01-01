// Plain JavaScript, because the search thread loads it too, without a build step.
import { closeSync, constants, fstatSync, lstatSync, openSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

/**
 * Follows links for the part of the path that exists, and keeps the rest as
 * is, so a file that is about to be created can be checked too. A link to a
 * missing target throws: writing through it would create the target.
 * @param {string} path
 * @returns {string}
 */
function realPathOf(path) {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPathOf(parent), basename(path));
}

/**
 * The real path, or an error for anything that leaves the root: "..", another absolute path, a link.
 * @param {string} root
 * @param {string} path
 */
export function resolveInside(root, path) {
  let real;
  try {
    real = realPathOf(resolve(root, path));
  } catch {
    // A link to nowhere, or a folder that can't be read.
  }
  if (!real || (real !== root && !real.startsWith(root + sep))) throw new Error(`${path} is outside the project`);
  return real;
}

/**
 * Opens a file and then checks where it really is. Checking first and opening
 * later leaves a gap, in which a program can swap a folder for a link.
 * @param {string} root
 * @param {string} path
 * @param {number} flags
 */
export function openInside(root, path, flags) {
  const fd = openSync(resolveInside(root, path), flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o666);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) throw new Error(`${path} is not a file`);
    const real = resolveInside(root, path);
    const there = statSync(real);
    if (opened.ino !== there.ino || opened.dev !== there.dev) throw new Error(`${path} changed while it was being opened`);
    return { fd, real, size: opened.size };
  } catch (err) {
    closeSync(fd);
    throw err;
  }
}

/**
 * Names as the file system compares them. macOS takes "ſ" for "s", and capitals for small letters.
 * @param {string} name
 */
export const plainName = (name) => name.normalize("NFKC").replace(/\p{Cf}/gu, "").toLowerCase();

/**
 * Files that usually hold secrets. Commands can't read them, read_file asks first, search skips them.
 * @param {string} path
 */
export function isPrivate(path) {
  const name = plainName(basename(path));
  if (/^\.env\.(example|sample|template)$/.test(name)) return false;
  return /^(\.env(\..*)?|.*\.(pem|key)|id_rsa|id_ed25519|\.npmrc|\.netrc)$/.test(name);
}
