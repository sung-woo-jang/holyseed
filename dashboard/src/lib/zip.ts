/**
 * 압축 없이(저장 방식) 묶는 최소 ZIP 작성기.
 * 사진은 이미 압축된 형식이라 다시 압축해도 거의 줄지 않아서, 라이브러리 없이 이걸로 충분하다.
 *
 * 메모리: 파일을 하나씩 add 하면 CRC 계산에만 그 파일 바이트를 잠깐 읽고 버린다. ZIP 본문에는
 * 원본 Blob을 그대로 이어 붙이므로(복사 없음) 큰 Blob은 브라우저가 디스크로 내려 관리한다.
 * 그래서 수백 장을 묶어도 JS 힙엔 한 장 분량만 올라간다.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosDateTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, date }
}

/** 파일을 하나씩 add 하고 마지막에 finish 로 ZIP Blob을 받는다. 같은 이름은 _2, _3 … 을 붙인다 */
export class ZipWriter {
  private readonly enc = new TextEncoder()
  private readonly stamp = dosDateTime(new Date())
  private readonly parts: BlobPart[] = []
  private readonly central: Uint8Array[] = []
  private readonly used = new Map<string, number>()
  private offset = 0
  count = 0

  private uniqueName(name: string) {
    const n = (this.used.get(name) ?? 0) + 1
    this.used.set(name, n)
    return n > 1 ? name.replace(/(\.[^.]+)?$/, (ext) => `_${n}${ext}`) : name
  }

  async add(rawName: string, blob: Blob) {
    const name = this.enc.encode(this.uniqueName(rawName))
    const crc = crc32(new Uint8Array(await blob.arrayBuffer())) // 읽고 바로 버림
    const size = blob.size
    const { time, date } = this.stamp

    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // 파일 이름 UTF-8
    local.setUint16(8, 0, true) // 저장(무압축)
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, size, true)
    local.setUint32(22, size, true)
    local.setUint16(26, name.length, true)
    local.setUint16(28, 0, true)
    this.parts.push(local.buffer, name, blob)

    const cd = new DataView(new ArrayBuffer(46))
    cd.setUint32(0, 0x02014b50, true)
    cd.setUint16(4, 20, true)
    cd.setUint16(6, 20, true)
    cd.setUint16(8, 0x0800, true)
    cd.setUint16(10, 0, true)
    cd.setUint16(12, time, true)
    cd.setUint16(14, date, true)
    cd.setUint32(16, crc, true)
    cd.setUint32(20, size, true)
    cd.setUint32(24, size, true)
    cd.setUint16(28, name.length, true)
    cd.setUint32(42, this.offset, true)
    const entry = new Uint8Array(46 + name.length)
    entry.set(new Uint8Array(cd.buffer), 0)
    entry.set(name, 46)
    this.central.push(entry)

    this.offset += 30 + name.length + size
    this.count++
    // ZIP32 한계(4GB). 넘으면 깨진 파일이 되니 미리 막는다
    if (this.offset > 0xffffffff) throw new Error('ZIP이 4GB를 넘어요. 쪽이나 해상도를 줄여 나눠 받아 주세요.')
  }

  finish(): Blob {
    const cdSize = this.central.reduce((s, e) => s + e.length, 0)
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, this.count, true)
    end.setUint16(10, this.count, true)
    end.setUint32(12, cdSize, true)
    end.setUint32(16, this.offset, true)
    return new Blob([...this.parts, ...this.central, end.buffer], { type: 'application/zip' })
  }
}

/** 한꺼번에 묶을 때용 */
export async function makeZip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const zip = new ZipWriter()
  for (const f of files) await zip.add(f.name, f.blob)
  return zip.finish()
}
