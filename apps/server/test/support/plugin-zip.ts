import { crc32, deflateRawSync } from 'node:zlib'

// builds a .zip like the zip tools do: the files, then the list of files at the end

type ZipValue =
    | string
    | {
          data: string | Buffer
          mode?: number
          store?: boolean
          /** the size the zip claims, when it lies */
          claimedSize?: number
          encrypted?: boolean
      }

export const makeZip = (files: Record<string, ZipValue> | [string, ZipValue][]): Buffer => {
    const blocks: Buffer[] = []
    const list: Buffer[] = []
    let offset = 0
    const entries = Array.isArray(files) ? files : Object.entries(files)
    for (const [path, value] of entries) {
        const item = typeof value === 'string' ? { data: value } : value
        const data = Buffer.from(item.data as string)
        const packed = item.store ? data : deflateRawSync(data)
        const name = Buffer.from(path, 'utf8')
        const common = Buffer.alloc(26)
        common.writeUInt16LE(20, 0)
        common.writeUInt16LE(item.encrypted ? 1 : 0, 2)
        common.writeUInt16LE(item.store ? 0 : 8, 4)
        common.writeUInt32LE(crc32(data), 10)
        common.writeUInt32LE(packed.length, 14)
        common.writeUInt32LE(item.claimedSize ?? data.length, 18)
        common.writeUInt16LE(name.length, 22)
        const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), common, name, packed])
        const tail = Buffer.alloc(14)
        tail.writeUInt32LE(((item.mode ?? 0o100644) << 16) >>> 0, 6)
        tail.writeUInt32LE(offset, 10)
        list.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x03', 'latin1'), common, tail, name]))
        blocks.push(local)
        offset += local.length
    }
    const directory = Buffer.concat(list)
    const end = Buffer.alloc(22)
    end.write('PK\x05\x06', 0, 'latin1')
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(directory.length, 12)
    end.writeUInt32LE(offset, 16)
    return Buffer.concat([...blocks, directory, end])
}
