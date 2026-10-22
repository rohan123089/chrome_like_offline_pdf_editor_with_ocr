/**
 * Minimal zip support without a library.
 * - zipStore / unzipStore: small in-memory archives (the .mcpb bundle).
 * - writeZipStream: stored entries copied straight from disk, so a note bundle with large PDFs never
 *   sits in memory. No ZIP64: the whole archive must stay under 4 GB and 65535 entries.
 * - readZipDirectory / entryReadStream: read any zip (stored or deflated) entry by entry from disk.
 */

const fs = require("node:fs");
const { Readable } = require("node:stream");
const zlib = require("node:zlib");

const MAX_ZIP_BYTES = 0xffffffff;
const MAX_ZIP_ENTRIES = 0xffff;
const UTF8_FLAG = 0x0800;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Running CRC-32: start at 0, feed chunks in order. */
function crc32Update(crc, buf) {
  if (typeof zlib.crc32 === "function") return zlib.crc32(buf, crc) >>> 0;
  let c = (crc ^ 0xffffffff) >>> 0;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function crc32(buf) {
  return crc32Update(0, buf);
}

function dosTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function localHeader({ nameBuf, crc, size, time, date }) {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(UTF8_FLAG, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(size, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  return local;
}

function centralHeader({ nameBuf, crc, size, time, date, offset }) {
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(UTF8_FLAG, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(size, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(offset, 42);
  return central;
}

function endRecord(count, centralSize, centralOffset) {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  return end;
}

/** @param {{ name: string, data: Buffer }[]} entries */
function zipStore(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const { time, date } = dosTime();
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = localHeader({ nameBuf, crc, size: data.length, time, date });
    locals.push(local, nameBuf, data);
    centrals.push(centralHeader({ nameBuf, crc, size: data.length, time, date, offset }), nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  return Buffer.concat([...locals, ...centrals, endRecord(entries.length, centralSize, offset)]);
}

/** Entries of an in-memory zip: [{ name, data, crc }]. Stored and deflated entries. */
function unzipStore(buf) {
  const endAt = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error("Not a zip file.");
  const count = buf.readUInt16LE(endAt + 10);
  let p = buf.readUInt32LE(endAt + 16);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const method = buf.readUInt16LE(p + 10);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const compSize = buf.readUInt32LE(p + 20);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const lName = buf.readUInt16LE(local + 26);
    const lExtra = buf.readUInt16LE(local + 28);
    const start = local + 30 + lName + lExtra;
    const raw = buf.subarray(start, start + compSize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    out.push({ name, data, crc: buf.readUInt32LE(p + 16) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

class ZipError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** Bytes the archive will take, so callers can refuse before writing anything. */
function zipSizeOf(entries) {
  let total = 22;
  for (const e of entries) {
    const n = Buffer.byteLength(e.name, "utf8");
    total += 30 + n + e.size + 46 + n;
  }
  return total;
}

function checkZipLimits(entries) {
  if (entries.length > MAX_ZIP_ENTRIES) throw new ZipError(`Too many files for one zip (${entries.length}; the limit is ${MAX_ZIP_ENTRIES}).`, "too-many");
  const total = zipSizeOf(entries);
  if (total > MAX_ZIP_BYTES) throw new ZipError(`The bundle would be ${(total / 1024 ** 3).toFixed(1)} GB; zips without ZIP64 stop at 4 GB. Leave out some files.`, "too-large");
  return total;
}

/**
 * Writes a stored zip to `destPath` through `<destPath>.part`, renamed when complete.
 * Entries: { name, data } (in memory) or { name, filePath, size, crc } (copied from disk; size and
 * crc measured beforehand, and checked again while copying so a file changed since then fails).
 * @returns {Promise<{ path: string, bytes: number }>}
 */
async function writeZipStream(destPath, entries) {
  const prepared = entries.map((e) => {
    if (e.data) {
      const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
      return { name: e.name, data, size: data.length, crc: crc32(data) };
    }
    if (!e.filePath || !Number.isFinite(e.size) || !Number.isFinite(e.crc)) throw new ZipError(`Missing size or checksum for ${e.name}.`, "bad-entry");
    return { name: e.name, filePath: e.filePath, size: e.size, crc: e.crc >>> 0 };
  });
  checkZipLimits(prepared);
  const part = `${destPath}.part`;
  const fh = await fs.promises.open(part, "w");
  const { time, date } = dosTime();
  const centrals = [];
  let offset = 0;
  let ok = false;
  try {
    for (const e of prepared) {
      const nameBuf = Buffer.from(e.name, "utf8");
      const local = localHeader({ nameBuf, crc: e.crc, size: e.size, time, date });
      await fh.write(local);
      await fh.write(nameBuf);
      if (e.data) {
        if (e.data.length) await fh.write(e.data);
      } else {
        let crc = 0;
        let size = 0;
        for await (const chunk of fs.createReadStream(e.filePath)) {
          size += chunk.length;
          if (size > e.size) break;
          crc = crc32Update(crc, chunk);
          await fh.write(chunk);
        }
        if (size !== e.size || crc !== e.crc) throw new ZipError(`“${e.name}” changed while the bundle was being written. Try the export again.`, "changed");
      }
      centrals.push(centralHeader({ nameBuf, crc: e.crc, size: e.size, time, date, offset }), nameBuf);
      offset += local.length + nameBuf.length + e.size;
    }
    const centralSize = centrals.reduce((n, b) => n + b.length, 0);
    for (const b of centrals) await fh.write(b);
    await fh.write(endRecord(prepared.length, centralSize, offset));
    await fh.close();
    await fs.promises.rename(part, destPath);
    ok = true;
    return { path: destPath, bytes: offset + centralSize + 22 };
  } finally {
    if (!ok) {
      await fh.close().catch(() => {});
      await fs.promises.unlink(part).catch(() => {});
    }
  }
}

/**
 * The central directory of a zip on disk, without reading the file contents.
 * @returns {Promise<{ name: string, method: number, flags: number, crc: number, compSize: number, size: number, localOffset: number }[]>}
 */
async function readZipDirectory(filePath) {
  const fh = await fs.promises.open(filePath, "r");
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    const endAt = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (endAt < 0 || endAt + 22 > tailLen) throw new ZipError("That file isn't a zip.", "not-zip");
    const count = tail.readUInt16LE(endAt + 10);
    const cdSize = tail.readUInt32LE(endAt + 12);
    const cdOffset = tail.readUInt32LE(endAt + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new ZipError("This zip uses ZIP64 (over 4 GB), which isn't supported.", "zip64");
    if (cdOffset + cdSize > size) throw new ZipError("That zip is damaged or incomplete.", "damaged");
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const out = [];
    let p = 0;
    for (let i = 0; i < count; i += 1) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new ZipError("That zip is damaged or incomplete.", "damaged");
      const flags = cd.readUInt16LE(p + 8);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      out.push({
        name: cd.subarray(p + 46, p + 46 + nameLen).toString("utf8"),
        flags,
        method: cd.readUInt16LE(p + 10),
        crc: cd.readUInt32LE(p + 16),
        compSize: cd.readUInt32LE(p + 20),
        size: cd.readUInt32LE(p + 24),
        localOffset: cd.readUInt32LE(p + 42),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** A readable stream of one entry's uncompressed bytes. */
async function entryReadStream(filePath, entry) {
  if (entry.flags & 1) throw new ZipError(`“${entry.name}” is password-protected.`, "encrypted");
  if (entry.method !== 0 && entry.method !== 8) throw new ZipError(`“${entry.name}” uses a compression method that isn't supported.`, "method");
  const fh = await fs.promises.open(filePath, "r");
  let start;
  try {
    const head = Buffer.alloc(30);
    await fh.read(head, 0, 30, entry.localOffset);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new ZipError("That zip is damaged or incomplete.", "damaged");
    start = entry.localOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  } finally {
    await fh.close();
  }
  const raw = entry.compSize ? fs.createReadStream(filePath, { start, end: start + entry.compSize - 1 }) : Readable.from([]);
  if (entry.method === 0) return raw;
  const inflate = zlib.createInflateRaw();
  raw.on("error", (error) => inflate.destroy(error));
  return raw.pipe(inflate);
}

module.exports = {
  crc32,
  crc32Update,
  dosTime,
  zipStore,
  unzipStore,
  writeZipStream,
  readZipDirectory,
  entryReadStream,
  zipSizeOf,
  checkZipLimits,
  ZipError,
  MAX_ZIP_BYTES,
};
