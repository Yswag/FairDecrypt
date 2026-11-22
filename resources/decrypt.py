#!/usr/bin/env python3
"""FairPlay 直解：mremap_encrypted + vm_read_overwrite。

由 FairDecrypt 呼叫。參數從 SCRIPTING_QUERY_PARAMETERS 讀：
  {"app": "<Payload/Name.app>", "log": "<progress.log>"}
解完會把每個 Mach-O 的 cryptid 歸零、刪掉 SC_Info，
最後印出 `RESULT {...}` 給上層解析。
"""

import ctypes
import json
import math
import os
import plistlib
import shutil
import struct
import sys

PAGE = os.sysconf("SC_PAGESIZE")
MAP_PRIVATE = 0x0002
PROT_READ = 0x0001
PROT_EXEC = 0x0004
MAP_FAILED = ctypes.c_void_p(-1).value

MH_MAGIC_64 = 0xFEEDFACF
FAT_MAGIC = 0xCAFEBABE
LC_ENCRYPTION_INFO = 0x21
LC_ENCRYPTION_INFO_64 = 0x2C

CHUNK = 4 * 1024 * 1024
SAMPLE = 4 * 1024 * 1024

RET_WORDS = (0xD65F03C0, 0xD503237F, 0xD65F0FFF)

libc = ctypes.CDLL(None, use_errno=True)
libc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int64]
libc.mmap.restype = ctypes.c_void_p
libc.munmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
libc.munmap.restype = ctypes.c_int
libc.mremap_encrypted.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32]
libc.mremap_encrypted.restype = ctypes.c_int
libc.vm_read_overwrite.argtypes = [ctypes.c_uint32, ctypes.c_uint64, ctypes.c_uint64, ctypes.c_uint64, ctypes.POINTER(ctypes.c_uint64)]
libc.vm_read_overwrite.restype = ctypes.c_int
MACH_TASK_SELF = ctypes.c_uint32.in_dll(libc, "mach_task_self_").value


class Logger:
    def __init__(self, path):
        self.handle = open(path, "w", encoding="utf-8")

    def __call__(self, text):
        print(text, flush=True)
        self.handle.write(text + "\n")
        self.handle.flush()

    def close(self):
        self.handle.close()


def align_up(value):
    return (value + PAGE - 1) & ~(PAGE - 1)


def entropy(buf):
    if not buf:
        return 0.0
    counts = [0] * 256
    for byte in buf:
        counts[byte] += 1
    total = float(len(buf))
    result = 0.0
    for count in counts:
        if count:
            p = count / total
            result -= p * math.log2(p)
    return result


def code_words(buf):
    count = len(buf) // 4
    if count == 0:
        return 0
    words = struct.unpack_from("<%dI" % count, buf, 0)
    return sum(1 for word in words if word in RET_WORDS)


def read_vm(address, length):
    buffer = (ctypes.c_ubyte * length)()
    written = ctypes.c_uint64(0)
    kr = libc.vm_read_overwrite(
        MACH_TASK_SELF, address, length, ctypes.addressof(buffer), ctypes.byref(written)
    )
    if kr != 0 or written.value != length:
        return None
    return bytes(buffer)


class Slice:
    __slots__ = ("slice_off", "cputype", "cpusubtype", "cryptoff", "cryptsize", "cryptid", "cryptid_at")

    def __init__(self, slice_off, cputype, cpusubtype, cryptoff, cryptsize, cryptid, cryptid_at):
        self.slice_off = slice_off
        self.cputype = cputype
        self.cpusubtype = cpusubtype
        self.cryptoff = cryptoff
        self.cryptsize = cryptsize
        self.cryptid = cryptid
        self.cryptid_at = cryptid_at


def arch_name(cputype, cpusubtype):
    if cputype != 0x0100000C:
        return "cpu:0x%x" % cputype
    return "arm64e" if (cpusubtype & 0x00FFFFFF) == 2 else "arm64"


def parse_slice(handle, offset):
    handle.seek(offset)
    header = handle.read(32)
    if len(header) < 32:
        return None
    magic, cputype, cpusubtype, _filetype, ncmds, sizeofcmds = struct.unpack_from("<6I", header, 0)
    if magic != MH_MAGIC_64 or ncmds == 0 or sizeofcmds == 0 or sizeofcmds > 4 * 1024 * 1024:
        return None
    handle.seek(offset + 32)
    commands = handle.read(sizeofcmds)
    if len(commands) < sizeofcmds:
        return None

    cursor = 0
    for _ in range(ncmds):
        if cursor + 8 > len(commands):
            break
        cmd, cmdsize = struct.unpack_from("<2I", commands, cursor)
        if cmdsize < 8 or cursor + cmdsize > len(commands):
            break
        if cmd in (LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64):
            cryptoff, cryptsize, cryptid = struct.unpack_from("<3I", commands, cursor + 8)
            return Slice(offset, cputype, cpusubtype, cryptoff, cryptsize, cryptid, offset + 32 + cursor + 16)
        cursor += cmdsize
    return None


def slice_offsets(handle):
    handle.seek(0)
    head = handle.read(8)
    if len(head) < 8:
        return []
    be_magic = struct.unpack_from(">I", head, 0)[0]
    if be_magic in (FAT_MAGIC, 0xCAFEBABF):
        wide = be_magic == 0xCAFEBABF
        count = struct.unpack_from(">I", head, 4)[0]
        offsets = []
        entry = 32 if wide else 20
        handle.seek(8)
        for _ in range(count):
            raw = handle.read(entry)
            if len(raw) < entry:
                break
            if wide:
                _ct, _cst, off = struct.unpack_from(">IIQ", raw, 0)
            else:
                _ct, _cst, off = struct.unpack_from(">III", raw, 0)
            offsets.append(off)
        return offsets
    if struct.unpack_from("<I", head, 0)[0] == MH_MAGIC_64:
        return [0]
    return []


def attempt(path, sl, cryptid, prot, logger):
    """回傳 (成功與否, 說明)。"""
    if sl.cryptsize <= 0:
        return False, "cryptsize = 0"
    if sl.slice_off % PAGE or sl.cryptoff % PAGE:
        return False, "未頁對齊"

    rfd = os.open(path, os.O_RDONLY)
    try:
        map_len = align_up(sl.cryptoff + sl.cryptsize)
        ctypes.set_errno(0)
        base = libc.mmap(None, map_len, prot, MAP_PRIVATE, rfd, sl.slice_off)
        if not base or base == MAP_FAILED:
            return False, "mmap errno=%d" % ctypes.get_errno()
        try:
            ctypes.set_errno(0)
            rc = libc.mremap_encrypted(
                base + sl.cryptoff, sl.cryptsize, cryptid, sl.cputype, sl.cpusubtype
            )
            err = ctypes.get_errno()
            if rc != 0:
                return False, "mremap rc=%d errno=%d" % (rc, err)

            sample = min(sl.cryptsize, SAMPLE)
            cipher = os.pread(rfd, sample, sl.slice_off + sl.cryptoff)
            plain = read_vm(base + sl.cryptoff, sample)
            if plain is None:
                return False, "vm_read_overwrite 取樣失敗"
            if cipher == plain:
                return False, "內容沒變"
            h_cipher = entropy(cipher)
            h_plain = entropy(plain)
            if h_plain >= 7.5 or code_words(plain) <= code_words(cipher):
                return False, "entropy %.3f->%.3f code %d->%d" % (
                    h_cipher, h_plain, code_words(cipher), code_words(plain)
                )

            wfd = os.open(path, os.O_RDWR)
            try:
                offset = 0
                while offset < sl.cryptsize:
                    size = min(CHUNK, sl.cryptsize - offset)
                    data = read_vm(base + sl.cryptoff + offset, size)
                    if data is None:
                        return False, "vm_read_overwrite 第 %d 頁失敗" % (offset // PAGE)
                    written = 0
                    while written < len(data):
                        written += os.pwrite(
                            wfd, data[written:], sl.slice_off + sl.cryptoff + offset + written
                        )
                    offset += size
                os.pwrite(wfd, b"\0\0\0\0", sl.cryptid_at)
                os.fsync(wfd)
            finally:
                os.close(wfd)
            return True, "kr=0 entropy %.3f->%.3f" % (h_cipher, h_plain)
        finally:
            libc.munmap(base, map_len)
    finally:
        os.close(rfd)


def is_macho(path):
    try:
        with open(path, "rb") as handle:
            head = handle.read(4)
    except OSError:
        return False
    if len(head) < 4:
        return False
    return struct.unpack(">I", head)[0] in (FAT_MAGIC, 0xCAFEBABF) or struct.unpack("<I", head)[0] == MH_MAGIC_64


def macho_files(root):
    found = []
    for directory, subdirs, names in os.walk(root):
        if "SC_Info" in subdirs:
            subdirs.remove("SC_Info")
        for name in names:
            full = os.path.join(directory, name)
            if is_macho(full):
                found.append(full)
    found.sort()
    return found


def replicate_sinf(app):
    """framework／appex 的 SC_Info 只有 .supp 等空殼，sinf 要靠 Manifest 從主程式複製過來。

    mremap_encrypted 只認得自己 bundle 旁這份 sinf；沒有就先複製，再解。
    """
    manifest = os.path.join(app, "SC_Info", "Manifest.plist")
    if not os.path.exists(manifest):
        return 0
    try:
        with open(manifest, "rb") as handle:
            data = plistlib.load(handle)
    except Exception:
        return 0
    sources = data.get("SinfPaths") or []
    targets = data.get("SinfReplicationPaths") or []
    if not sources or not targets:
        return 0
    source = os.path.join(app, sources[0])
    if not os.path.exists(source):
        return 0
    with open(source, "rb") as handle:
        blob = handle.read()
    copied = 0
    for relative in targets:
        destination = os.path.join(app, relative)
        directory = os.path.dirname(destination)
        if directory:
            os.makedirs(directory, exist_ok=True)
        with open(destination, "wb") as handle:
            handle.write(blob)
        copied += 1
    return copied


def drop_scinfo(root):
    removed = 0
    for directory, subdirs, _names in os.walk(root, topdown=False):
        if os.path.basename(directory) == "SC_Info":
            shutil.rmtree(directory, ignore_errors=True)
            removed += 1
        elif "SC_Info" in subdirs:
            shutil.rmtree(os.path.join(directory, "SC_Info"), ignore_errors=True)
            removed += 1
    return removed


def main():
    params = json.loads(os.environ.get("SCRIPTING_QUERY_PARAMETERS", "{}"))
    app = params["app"]
    logger = Logger(params["log"])
    result_path = params.get("result")
    failures = []
    decrypted = 0
    plain = 0

    try:
        replicated = replicate_sinf(app)
        if replicated:
            logger("複製 sinf ×%d" % replicated)
        files = macho_files(app)
        logger("掃到 %d 個 Mach-O" % len(files))
        for path in files:
            relative = os.path.relpath(path, app)
            with open(path, "rb") as handle:
                offsets = slice_offsets(handle)
                slices = [parse_slice(handle, offset) for offset in offsets]
            slices = [item for item in slices if item]
            for sl in slices:
                if sl.cryptid == 0:
                    plain += 1
                    continue
                tag = "%s [%s]" % (relative, arch_name(sl.cputype, sl.cpusubtype))
                ok = False
                reason = ""
                for cryptid, prot in ((2, PROT_READ), (1, PROT_READ | PROT_EXEC)):
                    ok, reason = attempt(path, sl, cryptid, prot, logger)
                    if ok:
                        reason += " (cryptid=%d)" % cryptid
                        break
                if ok:
                    decrypted += 1
                    logger("ok  %s %s" % (tag, reason))
                else:
                    failures.append("%s：%s" % (tag, reason))
                    logger("err %s %s" % (tag, reason))
        removed = drop_scinfo(app)
        logger("清掉 %d 個 SC_Info，成功 %d，明文 %d，失敗 %d" % (removed, decrypted, plain, len(failures)))
        result = {
            "ok": not failures,
            "decrypted": decrypted,
            "plain": plain,
            "failed": failures,
        }
        if result_path:
            with open(result_path, "w", encoding="utf-8") as handle:
                json.dump(result, handle)
        print("RESULT " + json.dumps(result), flush=True)
    finally:
        logger.close()


if __name__ == "__main__":
    main()
