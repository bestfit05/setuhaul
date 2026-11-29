# Give a browser-recorded fragmented MP4 a real duration: set mvhd/tkhd/mdhd durations and add an mehd box.
import struct, sys
src, dst = sys.argv[1], sys.argv[2]
d = bytearray(open(src, 'rb').read())
def boxes(off, end):
    while off < end:
        size, typ = struct.unpack('>I4s', d[off:off+8]); hdr = 8
        if size == 1: size = struct.unpack('>Q', d[off+8:off+16])[0]; hdr = 16
        if size == 0: size = end - off
        yield typ.decode('latin1'), off, size, hdr
        off += size
def child(off, size, hdr, name):
    for t, o, s, h in boxes(off + hdr, off + size):
        if t == name: return o, s, h
top = list(boxes(0, len(d)))
moov = next((o, s, h) for t, o, s, h in top if t == 'moov')
trak = child(*moov, 'trak'); mdia = child(*trak, 'mdia'); mdhd = child(*mdia, 'mdhd')
v = d[mdhd[0] + 8]
ts = struct.unpack('>I', d[mdhd[0] + (20 if v == 0 else 28): mdhd[0] + (24 if v == 0 else 32)])[0]
trex = child(*child(*moov, 'mvex'), 'trex'); trex_dur = struct.unpack('>I', d[trex[0]+20:trex[0]+24])[0]
end_time = 0
flags_seen = set()
for t, o, s, h in top:
    if t != 'moof': continue
    traf = child(o, s, h, 'traf'); tfhd = child(*traf, 'tfhd'); tfdt = child(*traf, 'tfdt'); trun = child(*traf, 'trun')
    tf = struct.unpack('>I', d[tfhd[0]+8:tfhd[0]+12])[0] & 0xFFFFFF; flags_seen.add(tf)
    p = tfhd[0] + 16; default = trex_dur
    if tf & 0x01: p += 8
    if tf & 0x02: p += 4
    if tf & 0x08: default = struct.unpack('>I', d[p:p+4])[0]
    tv = d[tfdt[0] + 8]
    base = struct.unpack('>I', d[tfdt[0]+12:tfdt[0]+16])[0] if tv == 0 else struct.unpack('>Q', d[tfdt[0]+12:tfdt[0]+20])[0]
    rf = struct.unpack('>I', d[trun[0]+8:trun[0]+12])[0] & 0xFFFFFF
    n = struct.unpack('>I', d[trun[0]+12:trun[0]+16])[0]; q = trun[0] + 16
    if rf & 0x01: q += 4
    if rf & 0x04: q += 4
    per = 4 * sum(bool(rf & f) for f in (0x100, 0x200, 0x400, 0x800)); total = 0
    for i in range(n):
        total += struct.unpack('>I', d[q:q+4])[0] if rf & 0x100 else default
        q += per
    end_time = max(end_time, base + total)
assert not any(f & 0x01 for f in flags_seen), "absolute data offsets; cannot shift"
mv_dur = round(end_time / ts * 1000)
print(f"timescale={ts} duration={end_time / ts:.2f}s")
def set_dur(box, movie_ts_units, val_32_off, val_64_off):
    o = box[0]; v = d[o + 8]
    if v == 0: d[o+val_32_off:o+val_32_off+4] = struct.pack('>I', movie_ts_units)
    else: d[o+val_64_off:o+val_64_off+8] = struct.pack('>Q', movie_ts_units)
mvhd = child(*moov, 'mvhd'); mv_ts = struct.unpack('>I', d[mvhd[0]+20:mvhd[0]+24])[0] if d[mvhd[0]+8] == 0 else struct.unpack('>I', d[mvhd[0]+28:mvhd[0]+32])[0]
mvd = round(end_time / ts * mv_ts)
set_dur(mvhd, mvd, 24, 32)
set_dur(child(*trak, 'tkhd'), mvd, 28, 36)
set_dur(mdhd, end_time, 24, 32)
# insert mehd (v0) at the start of mvex, growing mvex and moov
mvex = child(*moov, 'mvex')
mehd = struct.pack('>I4sI I', 16, b'mehd', 0, mvd)
ins = mvex[0] + mvex[2]
d[ins:ins] = mehd
d[mvex[0]:mvex[0]+4] = struct.pack('>I', mvex[1] + 16)
d[moov[0]:moov[0]+4] = struct.pack('>I', moov[1] + 16)
open(dst, 'wb').write(d)
