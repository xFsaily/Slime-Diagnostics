export const MAX_UF2_BYTES = 2 * 1024 * 1024;

const blockSize = 512;
const payloadSize = 256;
const nrf52840Family = 0xada52840;

export type Uf2Inspection =
  | { error: 'format' | 'family' | 'application' }
  | {
      target?: string;
      version?: string;
      commit?: string;
      buildTime?: string;
      firstAddress: number;
      endAddress: number;
    };

export function inspectUf2(bytes: Uint8Array): Uf2Inspection {
  if (!bytes.length || bytes.length > MAX_UF2_BYTES || bytes.length % blockSize) {
    return { error: 'format' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length / blockSize;
  const blocks = [];
  const indices = new Set<number>();
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    if (
      view.getUint32(offset, true) !== 0x0a324655 ||
      view.getUint32(offset + 4, true) !== 0x9e5d5157 ||
      view.getUint32(offset + 508, true) !== 0x0ab16f30
    ) {
      return { error: 'format' };
    }
    const flags = view.getUint32(offset + 8, true);
    if (!(flags & 0x2000) || view.getUint32(offset + 28, true) !== nrf52840Family) {
      return { error: 'family' };
    }
    const address = view.getUint32(offset + 12, true);
    if (
      flags & 0x1001 ||
      address < 0x1000 ||
      address % payloadSize ||
      address + payloadSize > 0x100000 ||
      view.getUint32(offset + 16, true) !== payloadSize
    ) {
      return { error: 'application' };
    }
    const index = view.getUint32(offset + 20, true);
    if (
      index >= count ||
      indices.has(index) ||
      view.getUint32(offset + 24, true) !== count
    ) {
      return { error: 'format' };
    }
    indices.add(index);
    blocks.push({ address, offset });
  }
  blocks.sort((a, b) => a.address - b.address);
  const firstAddress = blocks[0].address;
  const endAddress = blocks[blocks.length - 1].address + payloadSize;
  const image = new Uint8Array(endAddress - firstAddress);
  let nextAddress = firstAddress;
  for (const { address, offset } of blocks) {
    if (address < nextAddress) return { error: 'format' };
    image.set(
      bytes.subarray(offset + 32, offset + 32 + payloadSize),
      address - firstAddress
    );
    nextAddress = address + payloadSize;
  }

  const text = new TextDecoder('latin1').decode(image);
  const targets = new Set(
    text
      .match(/\b[a-z0-9_-]+\/nrf52840\/[a-z0-9_-]+\b/gi)
      ?.map((value) => value.toLowerCase())
  );
  const reportedTarget = text.match(
    /\bTarget:[ \t]*([a-z0-9_-]+\/nrf52840(?:\/[a-z0-9_-]+)?)\b/i
  )?.[1];
  const target =
    reportedTarget?.toLowerCase() ??
    (targets.size === 1 ? targets.values().next().value : undefined);
  const firmware = text.match(
    /\b(SlimeVR-[\w-]+\s+v?\d[\w.+-]*)(?![\w.+-])(?:[ \t]+\(([^)\r\n]+)\))?/i
  );
  const version =
    firmware?.[1] ?? text.match(/\bFirmware Version:[ \t]*(v?\d[\w.+-]*)\b/i)?.[1];
  const metadata = firmware?.[2];
  return {
    target,
    version,
    commit: metadata?.match(/\bCommit\s+([a-f0-9]{7,40}(?:-dirty)?)\b/i)?.[1],
    buildTime: metadata?.match(
      /\bBuild\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?: UTC)?)\b/
    )?.[1],
    firstAddress,
    endAddress,
  };
}
