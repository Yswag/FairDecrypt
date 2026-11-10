// `./inspect/index` stays spelled out: the directory form resolves through a stale build cache.
export { inspectIPA } from "./inspect/index"
export type { InspectReport, MachOReport, SliceReport } from "./inspect/index"
export { openIPA } from "./inspect/entries"
export type { IpaEntries } from "./inspect/entries"
export type { Arch, MachOSlice } from "./inspect/macho"
export type { SignatureInfo } from "./inspect/signature"
export type { EntitlementValue } from "./inspect/der"
