import { Script } from "scripting"

/**
 * 讀 IPA 裡的單一檔案。`Archive` 是 Pro 專屬：有 Pro 就直接從壓縮檔抽，
 * 沒有就整包解到 tmp 再從資料夾讀。
 */
export interface IpaEntries {
  ipaPath: string
  /** 壓縮檔裡每個項目的相對路徑，目錄以 `/` 結尾。 */
  paths: string[]
  /** 超過 `limit` bytes 就丟錯，不讀進記憶體。 */
  read(path: string, limit?: number): Promise<Uint8Array>
  dispose(): Promise<void>
}

const UNZIP_ROOT = FileManager.temporaryDirectory + "/fairdecrypt-entries"

export async function openIPA(ipaPath: string, options: { useArchive?: boolean } = {}): Promise<IpaEntries> {
  const useArchive = options.useArchive ?? Script.hasFullAccess()
  return useArchive ? fromArchive(ipaPath) : await fromUnzip(ipaPath)
}

function fromArchive(ipaPath: string): IpaEntries {
  const archive = Archive.openForMode(ipaPath, "read")
  return {
    ipaPath,
    paths: archive.getEntryPaths(),
    async read(path: string, limit: number = Infinity): Promise<Uint8Array> {
      const chunks: Uint8Array[] = []
      let total = 0
      await archive.extract(path, chunk => {
        if (total > limit) return
        const bytes = new Uint8Array(chunk.toArrayBuffer())
        total += bytes.length
        chunks.push(bytes)
      })
      if (total > limit) throw new Error(`超過讀取上限：${path}`)
      const out = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.length
      }
      return out
    },
    async dispose(): Promise<void> {},
  }
}

async function fromUnzip(ipaPath: string): Promise<IpaEntries> {
  if (FileManager.existsSync(UNZIP_ROOT)) await FileManager.remove(UNZIP_ROOT)
  FileManager.createDirectorySync(UNZIP_ROOT, true)
  await FileManager.unzip(ipaPath, UNZIP_ROOT)

  const paths: string[] = []
  const walk = (relative: string): void => {
    const absolute = relative === "" ? UNZIP_ROOT : `${UNZIP_ROOT}/${relative}`
    for (const name of FileManager.readDirectorySync(absolute)) {
      const child = relative === "" ? name : `${relative}/${name}`
      if (FileManager.isDirectorySync(`${UNZIP_ROOT}/${child}`)) {
        paths.push(child + "/")
        walk(child)
      } else {
        paths.push(child)
      }
    }
  }
  walk("")

  return {
    ipaPath,
    paths,
    async read(path: string, limit: number = Infinity): Promise<Uint8Array> {
      const absolute = `${UNZIP_ROOT}/${path}`
      if ((FileManager.statSync(absolute)?.size ?? 0) > limit) throw new Error(`超過讀取上限：${path}`)
      const raw: any = FileManager.readAsBytesSync(absolute)
      return raw instanceof Uint8Array ? raw : new Uint8Array(raw)
    },
    async dispose(): Promise<void> {
      if (FileManager.existsSync(UNZIP_ROOT)) await FileManager.remove(UNZIP_ROOT)
    },
  }
}
