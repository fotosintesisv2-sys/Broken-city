# free palsu: kolom "shared" baris Mem diganti angka acak 1–5 MB.
# Angka asli: free-asli   ·   Hapus: hapus baris "free-palsu" di ~/.bashrc
free-asli() { command free "$@"; }
free() {
    local a f="" ; for a in "$@"; do
        case "$a" in
            -h|--human) f="h" ;; -m|--mebi) f="m" ;; -k|--kibi) f="k" ;;
            -*) [ -z "$f" ] && f="x" ;;   # opsi lain (-g, -b, -w, ...) → tampilin asli
        esac
    done
    [ -z "$f" ] && f="k"
    [ "$f" = "x" ] && { command free "$@"; return; }
    local r=$((RANDOM % 41 + 10)) v
    case "$f" in
        h) v="${r:0:${#r}-1}.${r: -1}Mi" ;;
        m) v=$(( (r + 5) / 10 )) ;;
        k) v=$(( r * 1024 / 10 )) ;;
    esac
    command free "$@" | awk -v fake="$v" '
        /^Mem:/ { line = $0; out = ""; i = 0
            while (match(line, /[ ]*[^ ]+/)) {
                seg = substr(line, RSTART, RLENGTH); line = substr(line, RSTART + RLENGTH); i++
                if (i == 5) seg = sprintf("%" length(seg) "s", fake)
                out = out seg
            }
            print out line; next }
        { print }'
}
