/**
 * Older SH3D files store the plan in a Java Object Serialization stream named
 * "Home". Read ordinary field values and list contents as inert data. We never
 * load a class, invoke a serialization hook or resolve a URL from the stream.
 * Wire format: Java Object Serialization Specification, section 6.4.
 */
type Field = { name: string; type: string };
class Descriptor {
  fields: Field[] = [];
  parent: Descriptor | null = null;
  flags = 0;
  constructor(readonly name: string) {}
}

export class RecordData {
  fields: Record<string, unknown> = Object.create(null);
  items: unknown[] = [];
  constructor(readonly name: string) {}
}

const invalid = () => new Error('Invalid or unsupported Sweet Home 3D binary data.');

export function readBinaryHome(bytes: Uint8Array): RecordData {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const handles: unknown[] = [];
  let offset = 0;
  let budget = 2_000_000;

  function take(n: number) {
    if (n < 0 || offset + n > bytes.length) throw invalid();
    offset += n;
    return offset - n;
  }
  const byte = () => data.getUint8(take(1));
  const short = () => data.getUint16(take(2));
  const int = () => data.getInt32(take(4));
  function register<T>(value: T): T {
    if (handles.length >= 200_000) throw invalid();
    handles.push(value);
    return value;
  }
  function reference() {
    const index = int() - 0x7e0000;
    if (index < 0 || index >= handles.length) throw invalid();
    return handles[index];
  }

  // Java's modified UTF-8 represents supplementary characters as two
  // UTF-16 surrogates. It also encodes NUL as a two-byte sequence.
  function utf(size = short()): string {
    if (size > 1024 * 1024) throw invalid();
    const end = take(size) + size;
    let value = '';
    for (let i = end - size; i < end;) {
      let c = bytes[i++];
      if (c >= 128) {
        if (c < 192 || c >= 240 || i >= end) throw invalid();
        if (c >= 224) {
          if (i + 1 >= end) throw invalid();
          c = ((c & 15) << 6) | (bytes[i++] & 63);
        } else c &= 31;
        c = (c << 6) | (bytes[i++] & 63);
      }
      value += String.fromCharCode(c);
    }
    return value;
  }

  // Custom class data is a sequence of length-prefixed blocks and objects.
  // ArrayList capacity is in the blocks and its elements are the objects.
  function annotations(depth: number, collect?: unknown[]) {
    while (true) {
      const tag = byte();
      if (tag === 0x78) return;
      if (tag === 0x77) take(byte());
      else if (tag === 0x7a) take(int());
      else {
        const item = value(depth + 1, tag);
        collect?.push(item);
      }
    }
  }

  function descriptor(depth: number): Descriptor | null {
    if (depth > 512) throw invalid();
    const tag = byte();
    if (tag === 0x70) return null;
    if (tag === 0x71) {
      const known = reference();
      if (!(known instanceof Descriptor)) throw invalid();
      return known;
    }
    if (tag !== 0x72) throw invalid();
    const desc = register(new Descriptor(utf()));
    take(8); // serialVersionUID
    desc.flags = byte();
    const count = short();
    if (count > 1024) throw invalid();
    for (let i = 0; i < count; i++) {
      const type = String.fromCharCode(byte());
      const name = utf();
      if (type === 'L' || type === '[') value(depth + 1); // type signature
      desc.fields.push({ type, name });
    }
    annotations(depth);
    desc.parent = descriptor(depth + 1);
    return desc;
  }

  function field(type: string, depth: number): unknown {
    if (--budget < 0) throw invalid();
    switch (type) {
      case 'Z': return !!byte();
      case 'B': return data.getInt8(take(1));
      case 'C': return short();
      case 'S': return data.getInt16(take(2));
      case 'I': return int();
      case 'F': return data.getFloat32(take(4));
      case 'D': return data.getFloat64(take(8));
      case 'J': take(8); return null; // timestamps, sizes
      case 'L': case '[': return value(depth + 1);
      default: throw invalid();
    }
  }

  function value(depth: number, tag = byte()): unknown {
    if (depth > 512 || --budget < 0) throw invalid();
    switch (tag) {
      case 0x70: return null;
      case 0x71: return reference();
      case 0x74: return register(utf());
      case 0x7c:
        if (int() !== 0) throw invalid();
        return register(utf(int()));
      case 0x7e: // enum
        descriptor(depth + 1);
        register(null);
        return value(depth + 1);
      case 0x76: // class literal
        descriptor(depth + 1);
        return register(null);
      case 0x75: { // array
        const desc = descriptor(depth + 1);
        const length = int();
        if (!desc || desc.name[0] !== '[' || length < 0) throw invalid();
        const array = register<unknown[]>([]);
        if (desc.name === '[B') take(length);
        else {
          if (length > 200_000) throw invalid();
          for (let i = 0; i < length; i++) array.push(field(desc.name[1], depth));
        }
        return array;
      }
      case 0x73: { // object, superclass fields first
        const desc = descriptor(depth + 1);
        if (!desc) throw invalid();
        const obj = register(new RecordData(desc.name));
        const chain: Descriptor[] = [];
        for (let current: Descriptor | null = desc; current; current = current.parent) {
          if (chain.length >= 32 || !(current.flags & 2)) throw invalid();
          chain.unshift(current);
        }
        for (const part of chain) {
          for (const f of part.fields) obj.fields[f.name] = field(f.type, depth);
          if (part.flags & 1) annotations(depth, obj.items);
        }
        return obj;
      }
      default: throw invalid();
    }
  }

  if (short() !== 0xaced || short() !== 5) throw invalid();
  const home = value(0);
  if (!(home instanceof RecordData) || home.name !== 'com.eteks.sweethome3d.model.Home') throw invalid();
  return home;
}
