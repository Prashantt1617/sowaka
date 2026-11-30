/**
 * A small zip writer that streams to a file: each entry is stored as is (no
 * compression), which suits bills since PDFs and photos are already
 * compressed, and keeps memory to one file at a time. Names are UTF-8
 * (bit 11), so a name in Hindi opens correctly. No zip64: callers keep the
 * archive under 4 GB and 65,535 entries (the bills zip caps far below both).
 */
import { createWriteStream, WriteStream } from 'node:fs';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

interface Entry { name: Buffer; crc: number; size: number; offset: number; time: number; date: number }

export class ZipFileWriter {
  private out: WriteStream;
  private offset = 0;
  private entries: Entry[] = [];
  private names = new Set<string>();

  private failed: Error | null = null;

  constructor(path: string) {
    this.out = createWriteStream(path);
    this.out.on('error', (e) => { this.failed = e; this.out.emit('drain'); });
  }

  private async write(buf: Buffer): Promise<void> {
    if (this.failed) throw this.failed;
    this.offset += buf.length;
    if (!this.out.write(buf)) await new Promise<void>((resolve) => this.out.once('drain', () => resolve()));
    if (this.failed) throw this.failed;
  }

  /** A name not yet used in this archive: "bill.pdf" twice becomes "bill (2).pdf". */
  uniqueName(name: string): string {
    let n = name;
    for (let i = 2; this.names.has(n.toLowerCase()); i++) {
      const dot = name.lastIndexOf('.');
      n = dot > 0 && dot > name.lastIndexOf('/') ? `${name.slice(0, dot)} (${i})${name.slice(dot)}` : `${name} (${i})`;
    }
    this.names.add(n.toLowerCase());
    return n;
  }

  async add(name: string, data: Buffer, at = new Date()): Promise<string> {
    const finalName = this.uniqueName(name);
    const nameBuf = Buffer.from(finalName, 'utf8');
    const crc = crc32(data);
    const { time, date } = dosTime(at);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4); // version needed
    h.writeUInt16LE(0x0800, 6); // UTF-8 names
    h.writeUInt16LE(0, 8); // stored
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    h.writeUInt16LE(0, 28);
    this.entries.push({ name: nameBuf, crc, size: data.length, offset: this.offset, time, date });
    await this.write(h);
    await this.write(nameBuf);
    await this.write(data);
    return finalName;
  }

  /** Writes the central directory and closes the file; resolves with the archive's size in bytes. */
  async finish(): Promise<number> {
    const start = this.offset;
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4); // made by
      c.writeUInt16LE(20, 6); // needed
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(0, 10);
      c.writeUInt16LE(e.time, 12);
      c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc, 16);
      c.writeUInt32LE(e.size, 20);
      c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      c.writeUInt16LE(0, 30); // extra
      c.writeUInt16LE(0, 32); // comment
      c.writeUInt16LE(0, 34); // disk
      c.writeUInt16LE(0, 36); // internal attrs
      c.writeUInt32LE(0, 38); // external attrs
      c.writeUInt32LE(e.offset, 42);
      await this.write(c);
      await this.write(e.name);
    }
    const size = this.offset - start;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(size, 12);
    end.writeUInt32LE(start, 16);
    await this.write(end);
    await new Promise<void>((resolve) => this.out.end(() => resolve()));
    if (this.failed) throw this.failed;
    return this.offset;
  }

  /** Stops early (an error part-way): closes the file without finishing it. */
  abort(): void { this.out.destroy(); }
}
