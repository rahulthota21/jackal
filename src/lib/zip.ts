import { makeZip } from "client-zip";

/*
 * Zip files without holding them in memory.
 *
 * Writing: entries are stored (not compressed) and streamed out one after another, with ZIP64
 * when an archive passes 4 GB. Reading: the list at the end of the file is parsed, and each
 * entry is a slice of the original Blob, read only when it is asked for.
 */

export interface ZipInput {
  name: string;
  /** A Blob, or pieces produced on the fly (an encrypted file). */
  input: Blob | AsyncIterable<Uint8Array<ArrayBuffer>>;
}

export function zipStream(entries: AsyncIterable<ZipInput>): ReadableStream<Uint8Array> {
  const now = new Date();
  async function* files() {
    for await (const entry of entries) yield { name: entry.name, input: entry.input, lastModified: now };
  }
  return makeZip(files());
}

export interface ZipEntry {
  name: string;
  /** Size once unpacked. */
  size: number;
  blob: () => Promise<Blob>;
}

export class NotAZipError extends Error {}

const view = async (blob: Blob, start: number, end: number) => new DataView(await blob.slice(start, end).arrayBuffer());
const u64 = (data: DataView, offset: number) => Number(data.getBigUint64(offset, true));

export async function readZip(file: Blob): Promise<Map<string, ZipEntry>> {
  if (file.size < 22) throw new NotAZipError("too small");
  const tailStart = Math.max(0, file.size - 65_557);
  const tail = await view(file, tailStart, file.size);
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i -= 1) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new NotAZipError("no directory");

  let count = tail.getUint16(end + 10, true);
  let directorySize = tail.getUint32(end + 12, true);
  let directoryOffset = tail.getUint32(end + 16, true);
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    const locatorAt = tailStart + end - 20;
    if (locatorAt < 0) throw new NotAZipError("bad zip64");
    const locator = await view(file, locatorAt, locatorAt + 20);
    if (locator.getUint32(0, true) !== 0x07064b50) throw new NotAZipError("bad zip64");
    const recordAt = u64(locator, 8);
    const record = await view(file, recordAt, recordAt + 56);
    if (record.getUint32(0, true) !== 0x06064b50) throw new NotAZipError("bad zip64");
    count = u64(record, 32);
    directorySize = u64(record, 40);
    directoryOffset = u64(record, 48);
  }

  const directory = await view(file, directoryOffset, directoryOffset + directorySize);
  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let at = 0;
  for (let n = 0; n < count && at + 46 <= directory.byteLength; n += 1) {
    if (directory.getUint32(at, true) !== 0x02014b50) throw new NotAZipError("bad directory");
    const method = directory.getUint16(at + 10, true);
    let packed = directory.getUint32(at + 20, true);
    let size = directory.getUint32(at + 24, true);
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    let offset = directory.getUint32(at + 42, true);
    const name = decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength));

    // ZIP64: the real numbers sit in an extra field, in this order, only for the ones that overflowed.
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const id = directory.getUint16(extra, true);
      const length = directory.getUint16(extra + 2, true);
      if (id === 0x0001) {
        let field = extra + 4;
        if (size === 0xffffffff) {
          size = u64(directory, field);
          field += 8;
        }
        if (packed === 0xffffffff) {
          packed = u64(directory, field);
          field += 8;
        }
        if (offset === 0xffffffff) offset = u64(directory, field);
      }
      extra += 4 + length;
    }
    at = extraEnd + commentLength;
    if (name.endsWith("/")) continue;

    const headerAt = offset;
    const packedSize = packed;
    entries.set(name, {
      name,
      size,
      blob: async () => {
        const header = await view(file, headerAt, headerAt + 30);
        if (header.getUint32(0, true) !== 0x04034b50) throw new NotAZipError("bad entry");
        const start = headerAt + 30 + header.getUint16(26, true) + header.getUint16(28, true);
        const data = file.slice(start, start + packedSize);
        if (method === 0) return data;
        if (method === 8) return new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
        throw new NotAZipError("unsupported compression");
      },
    });
  }
  return entries;
}
