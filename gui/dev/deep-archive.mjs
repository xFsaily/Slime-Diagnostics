import { lstat, open, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { basename } from 'node:path';
import { crc32 } from 'node:zlib';
import { deepGuide } from './log-guide.mjs';

// Stored (already gzipped) entries. Keep only the central directory in memory.
// A long trace or the combined archive can exceed the 32-bit ZIP size limit.
const max32 = 0xffffffff;

/**
 * @param {string} destination
 * @param {AsyncIterable<Uint8Array>} stream
 */
export async function saveDeepArchive(destination, stream) {
  const out = await open(destination, 'wx', 0o600);
  try {
    await pipeline(stream, out.createWriteStream());
  } catch (error) {
    await out.close().catch(() => undefined);
    await unlink(destination).catch(() => undefined);
    throw error;
  }
}

function write64(buffer, value, offset) {
  buffer.writeBigUInt64LE(BigInt(value), offset);
}
function extra64(values) {
  if (!values.length) return Buffer.alloc(0);
  const bytes = Buffer.alloc(4 + values.length * 8);
  bytes.writeUInt16LE(1, 0);
  bytes.writeUInt16LE(bytes.length - 4, 2);
  values.forEach((value, i) => write64(bytes, value, 4 + i * 8));
  return bytes;
}

function header(entry, offset, checksum) {
  const central = checksum !== undefined;
  const base = central ? 2 : 0;
  const name = Buffer.from(basename(entry.path));
  const large = entry.size >= max32;
  const extended = large ? [entry.size, entry.size] : [];
  if (central && offset >= max32) extended.push(offset);
  const extra = extra64(extended);
  const date = new Date(entry.time);
  const bytes = Buffer.alloc(central ? 46 : 30);
  bytes.writeUInt32LE(central ? 0x02014b50 : 0x04034b50, 0);
  if (central) bytes.writeUInt16LE(45, 4);
  bytes.writeUInt16LE(extra.length ? 45 : 20, base + 4);
  bytes.writeUInt16LE(8, base + 6); // CRC follows each streamed entry.
  bytes.writeUInt16LE(
    date.getHours() * 2048 + date.getMinutes() * 32 + (date.getSeconds() >> 1),
    base + 10
  );
  bytes.writeUInt16LE(
    (Math.max(1980, Math.min(2107, date.getFullYear())) - 1980) * 512 +
      (date.getMonth() + 1) * 32 +
      date.getDate(),
    base + 12
  );
  bytes.writeUInt32LE(checksum ?? 0, base + 14);
  bytes.writeUInt32LE(Math.min(entry.size, max32), base + 18);
  bytes.writeUInt32LE(Math.min(entry.size, max32), base + 22);
  bytes.writeUInt16LE(name.length, base + 26);
  bytes.writeUInt16LE(extra.length, base + 28);
  if (central) bytes.writeUInt32LE(Math.min(offset, max32), 42);
  return Buffer.concat([bytes, name, extra]);
}

function footer(count, size, offset) {
  const large = offset >= max32 || size >= max32 || count >= 65535;
  const pos = large ? 76 : 0;
  const bytes = Buffer.alloc(pos + 22);
  if (large) {
    bytes.writeUInt32LE(0x06064b50, 0);
    write64(bytes, 44, 4);
    bytes.writeUInt16LE(45, 12);
    bytes.writeUInt16LE(45, 14);
    write64(bytes, count, 24);
    write64(bytes, count, 32);
    write64(bytes, size, 40);
    write64(bytes, offset, 48);
    bytes.writeUInt32LE(0x07064b50, 56);
    write64(bytes, offset + size, 64);
    bytes.writeUInt32LE(1, 72);
  }
  bytes.writeUInt32LE(0x06054b50, pos);
  bytes.writeUInt16LE(Math.min(65535, count), pos + 8);
  bytes.writeUInt16LE(Math.min(65535, count), pos + 10);
  bytes.writeUInt32LE(Math.min(max32, size), pos + 12);
  bytes.writeUInt32LE(Math.min(max32, offset), pos + 16);
  return bytes;
}

function descriptor(size, crc) {
  const bytes = Buffer.alloc(size >= max32 ? 24 : 16);
  bytes.writeUInt32LE(0x08074b50, 0);
  bytes.writeUInt32LE(crc, 4);
  if (size >= max32) {
    write64(bytes, size, 8);
    write64(bytes, size, 16);
  } else {
    bytes.writeUInt32LE(size, 8);
    bytes.writeUInt32LE(size, 12);
  }
  return bytes;
}

/** @param {{path:string, size:number, time:number}[]} entries */
export async function* deepArchive(entries) {
  const central = [];
  let offset = 0;
  // The two small guide files are generated in memory. Recording bytes
  // still stream from disk without decompressing or rewriting any capture.
  for (const [path, data] of Object.entries(deepGuide())) {
    const entry = { path, size: data.length, time: Date.now() };
    const crc = crc32(data);
    const chunk = Buffer.concat([
      header(entry, offset),
      data,
      descriptor(data.length, crc),
    ]);
    central.push(header(entry, offset, crc));
    offset += chunk.length;
    yield chunk;
  }
  for (const entry of entries) {
    const stat = await lstat(entry.path);
    if (
      !stat.isFile() ||
      stat.size !== entry.size ||
      stat.mtimeMs !== entry.time
    )
      throw new Error('Recording changed');
    const file = await open(entry.path, 'r');
    try {
      const opened = await file.stat();
      if (opened.dev !== stat.dev || opened.ino !== stat.ino)
        throw new Error('Recording replaced');
      const local = header(entry, offset);
      yield local;
      let crc = 0,
        read = 0;
      for await (const chunk of file.createReadStream({
        autoClose: false,
        highWaterMark: 256 * 1024,
      })) {
        read += chunk.length;
        if (read > entry.size) throw new Error('Recording grew');
        crc = crc32(chunk, crc);
        yield chunk;
      }
      if (read !== entry.size || (await file.stat()).mtimeMs !== entry.time)
        throw new Error('Recording changed');
      const end = descriptor(read, crc);
      yield end;
      central.push(header(entry, offset, crc));
      offset += local.length + read + end.length;
    } finally {
      await file.close();
    }
  }
  let size = 0;
  for (const record of central) {
    yield record;
    size += record.length;
  }
  yield footer(central.length, size, offset);
}
