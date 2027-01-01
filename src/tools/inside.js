// Plain JavaScript, because the search thread loads it too, without a build step.
import { closeSync, constants, fstatSync, lstatSync, openSync, readlinkSync, realpathSync } from "node:fs";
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

/** macOS: refuse a link anywhere in the path, not only at its end. Node has no name for this flag. */
const O_NOFOLLOW_ANY = 0x20000000;
/** Linux: a folder to start from, without the right to list it. Node has no name for this one either. */
const O_PATH = 0x200000;

/**
 * Opens a path that holds no links, and fails if one has appeared since.
 * @param {string} real
 * @param {number} flags
 */
function openWithoutLinks(real, flags) {
  if (process.platform === "darwin") return openSync(real, flags | O_NOFOLLOW_ANY, 0o666);
  // Linux has no such flag for open(). So hold the folder, ask the system where it is, and open the file from there.
  const folder = openSync(dirname(real), O_PATH | constants.O_DIRECTORY);
  try {
    const at = `/proc/self/fd/${folder}`;
    if (readlinkSync(at) !== dirname(real)) throw new Error("a folder changed while the file was being opened");
    return openSync(`${at}/${basename(real)}`, flags | constants.O_NOFOLLOW, 0o666);
  } finally {
    closeSync(folder);
  }
}

/**
 * Opens a file inside the root. A program can swap a folder for a link between
 * the check and the opening, and no later check is sure to notice. So the
 * opening itself doesn't follow links.
 * @param {string} root
 * @param {string} path
 * @param {number} flags
 */
export function openInside(root, path, flags) {
  const real = resolveInside(root, path);
  const fd = openWithoutLinks(real, flags | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) throw new Error(`${path} is not a file`);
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
