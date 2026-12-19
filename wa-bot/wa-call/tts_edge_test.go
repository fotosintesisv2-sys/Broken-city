package main

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/purpshell/meowcaller"
)

// Modul edge_tts palsu: tes helper + sambungan Go tanpa internet.
const fakeEdgeTTS = `import os, asyncio
__version__ = "fake-1"
class Communicate:
    def __init__(self, text, voice, *, rate="+0%", pitch="+0Hz"):
        if text == "GAGAL":
            raise ValueError("ditolak server")
        self.text = text
        with open(os.environ["FAKE_ARGS"], "w") as a:
            a.write("|".join((text, voice, rate, pitch)))
    async def stream(self):
        if self.text == "LAMBAT":
            await asyncio.sleep(3)
        data = open(os.environ["FAKE_MP3"], "rb").read()
        n = len(data) // 4 + 1
        for i in range(0, len(data), n):
            yield {"type": "WordBoundary"}
            yield {"type": "audio", "data": data[i:i + n]}
            if self.text == "PUTUS" and i > 0:
                raise ConnectionError("koneksi putus")
            if self.text == "PELAN":
                await asyncio.sleep(0.4)
`

func needTools(t *testing.T) {
	for _, b := range []string{"python3", "ffmpeg"} {
		if _, err := exec.LookPath(b); err != nil {
			t.Skip(b + " gak ada")
		}
	}
}

func fakeEdgeEnv(t *testing.T) string {
	needTools(t)
	dir := t.TempDir()
	mod := filepath.Join(dir, "mods", "edge_tts")
	os.MkdirAll(mod, 0o755)
	os.WriteFile(filepath.Join(mod, "__init__.py"), []byte(fakeEdgeTTS), 0o644)
	mp3 := filepath.Join(dir, "sine.mp3")
	out, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=0.6:sample_rate=24000",
		"-ac", "1", "-b:a", "48k", mp3).CombinedOutput()
	if err != nil {
		t.Fatalf("ffmpeg: %v %s", err, out)
	}
	t.Setenv("PYTHONPATH", filepath.Join(dir, "mods"))
	t.Setenv("FAKE_MP3", mp3)
	t.Setenv("FAKE_ARGS", filepath.Join(dir, "args.txt"))
	return mp3
}

func TestEdgeHelperAndSpeakSource(t *testing.T) {
	fakeEdgeEnv(t)
	e := &edgeTTS{py: "python3"}
	if err := e.start(); err != nil {
		t.Fatal(err)
	}
	defer e.stopForTest()
	if e.version != "fake-1" {
		t.Fatalf("versi = %q", e.version)
	}
	old := edgeEng
	edgeEng = e
	defer func() { edgeEng = old }()

	cfg := config{TTS: "edge", TTSVoice: "id-ID-ArdiNeural", TTSRate: "+20%", TTSPitch: "-15Hz", TTSLang: "id", TTSWait: 5 * time.Second}
	warmTTS(cfg) // pemanasan gak boleh ganggu permintaan berikutnya
	warmTTS(cfg)
	out := filepath.Join(t.TempDir(), "a.mp3")
	if err := e.synth(context.Background(), cfg, `Yo "Budi", heh`, out, 5*time.Second); err != nil {
		t.Fatal(err)
	}
	args, _ := os.ReadFile(os.Getenv("FAKE_ARGS"))
	if string(args) != `Yo "Budi", heh|id-ID-ArdiNeural|+20%|-15Hz` {
		t.Fatalf("argumen ke edge_tts salah: %s", args)
	}

	src, err := speakSource(context.Background(), cfg, "halo")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for {
		f, err := src.ReadFrame()
		if err != nil {
			break
		}
		n += len(f)
	}
	src.Close()
	if sec := float64(n) / 16000; sec < 0.4 || sec > 1 {
		t.Fatalf("audio hasil decode %.2f dtk, harusnya ~0,6", sec)
	}

	// Helper mati di tengah jalan → kalimat itu gagal cepet (jatuh ke Google),
	// helper dinyalain ulang di belakang, kalimat berikutnya pakai Edge lagi.
	e.mu.Lock()
	p := e.proc
	e.mu.Unlock()
	p.cmd.Process.Kill()
	<-p.dead
	t0 := time.Now()
	if err := e.synth(context.Background(), cfg, "lagi", filepath.Join(t.TempDir(), "b.mp3"), 5*time.Second); err == nil {
		t.Fatal("pas helper mati harusnya gagal cepet")
	} else if time.Since(t0) > time.Second {
		t.Fatalf("gagalnya lama: %v", time.Since(t0))
	}
	var err2 error
	for i := 0; i < 100; i++ {
		time.Sleep(50 * time.Millisecond)
		if err2 = e.synth(context.Background(), cfg, "lagi", filepath.Join(t.TempDir(), "c.mp3"), 5*time.Second); err2 == nil {
			break
		}
	}
	if err2 != nil {
		t.Fatalf("helper gak nyala lagi: %v", err2)
	}
}

// Edge nolak → kalimat itu pakai Google, telepon gak diam.
func TestEdgeFailureFallsBackToGoogle(t *testing.T) {
	mp3 := fakeEdgeEnv(t)
	e := &edgeTTS{py: "python3"}
	if err := e.start(); err != nil {
		t.Fatal(err)
	}
	defer e.stopForTest()
	old := edgeEng
	edgeEng = e
	defer func() { edgeEng = old }()

	data, _ := os.ReadFile(mp3)
	var googleHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		googleHits.Add(1)
		w.Write(data)
	}))
	defer srv.Close()
	oldBase := ttsBase
	ttsBase = srv.URL
	defer func() { ttsBase = oldBase }()

	cfg := config{TTS: "edge", TTSVoice: "v", TTSRate: "+0%", TTSPitch: "+0Hz", TTSLang: "id", TTSWait: 3 * time.Second}
	src, err := speakSource(context.Background(), cfg, "GAGAL")
	if err != nil {
		t.Fatalf("harusnya jatuh ke Google: %v", err)
	}
	src.Close()
	if googleHits.Load() == 0 {
		t.Fatal("Google gak dipanggil")
	}
}

// edge-tts belum di-install → start gagal dengan pesan jelas (bot lanjut pakai Google).
func TestEdgeNotInstalled(t *testing.T) {
	needTools(t)
	t.Setenv("PYTHONPATH", t.TempDir())
	e := &edgeTTS{py: "python3"}
	err := e.start()
	if err == nil || !strings.Contains(err.Error(), "ModuleNotFoundError") {
		t.Fatalf("err = %v", err)
	}
}

func (e *edgeTTS) stopForTest() {
	e.mu.Lock()
	p := e.proc
	e.proc = nil
	e.mu.Unlock()
	if p != nil {
		p.cmd.Process.Kill()
	}
}

// Edge nyangkut: maksimal nunggu TTSWait, kalimat lain gak ketahan, dan
// abis 2x gagal Edge diistirahatin (langsung Google, gak nunggu lagi).
func TestEdgeSlowDoesNotBlock(t *testing.T) {
	mp3 := fakeEdgeEnv(t)
	e := &edgeTTS{py: "python3"}
	if err := e.start(); err != nil {
		t.Fatal(err)
	}
	defer e.stopForTest()
	old := edgeEng
	edgeEng = e
	defer func() { edgeEng = old }()
	data, _ := os.ReadFile(mp3)
	var googleHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		googleHits.Add(1)
		w.Write(data)
	}))
	defer srv.Close()
	oldBase := ttsBase
	ttsBase = srv.URL
	defer func() { ttsBase = oldBase }()

	cfg := config{TTS: "edge", TTSVoice: "v", TTSRate: "+0%", TTSPitch: "+0Hz", TTSLang: "id", TTSWait: 300 * time.Millisecond}
	t0 := time.Now()
	src, err := speakSource(context.Background(), cfg, "LAMBAT")
	if err != nil {
		t.Fatal(err)
	}
	src.Close()
	if d := time.Since(t0); d > 2*time.Second {
		t.Fatalf("nunggu Edge kelamaan: %v", d)
	}
	// kalimat biasa abis itu tetap pakai Edge (helper gak ketahan yang nyangkut)
	before := googleHits.Load()
	src, err = speakSource(context.Background(), cfg, "biasa")
	if err != nil {
		t.Fatal(err)
	}
	src.Close()
	if googleHits.Load() != before {
		t.Fatal("kalimat biasa harusnya tetap lewat Edge")
	}
	// 2x nyangkut berturut-turut → Edge diistirahatin
	speakSource(context.Background(), cfg, "LAMBAT")
	speakSource(context.Background(), cfg, "LAMBAT")
	if e.usable() {
		t.Fatal("abis 2x gagal berturut-turut Edge harusnya diistirahatin")
	}
	t1 := time.Now()
	before = googleHits.Load()
	src, err = speakSource(context.Background(), cfg, "LAMBAT")
	if err != nil {
		t.Fatal(err)
	}
	src.Close()
	if googleHits.Load() == before || time.Since(t1) > 200*time.Millisecond {
		t.Fatalf("pas diistirahatin harusnya langsung Google (%v)", time.Since(t1))
	}
}

func readAll(t *testing.T, src interface {
	ReadFrame() ([]float32, error)
	Close() error
}) (samples int, firstAt time.Duration) {
	t0 := time.Now()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		f, err := src.ReadFrame()
		if err != nil {
			src.Close()
			return
		}
		if len(f) > 0 && samples == 0 {
			firstAt = time.Since(t0)
		}
		if len(f) == 0 {
			time.Sleep(5 * time.Millisecond)
		}
		samples += len(f)
	}
	t.Fatal("sumber suara gak kelar-kelar")
	return
}

// Suara mulai diputer begitu potongan pertama nyampe, gak nunggu semuanya.
func TestEdgeStreamsBeforeComplete(t *testing.T) {
	fakeEdgeEnv(t)
	e := &edgeTTS{py: "python3"}
	if err := e.start(); err != nil {
		t.Fatal(err)
	}
	defer e.stopForTest()
	old := edgeEng
	edgeEng = e
	defer func() { edgeEng = old }()
	cfg := config{TTS: "edge", TTSVoice: "v", TTSRate: "+0%", TTSPitch: "+0Hz", TTSLang: "id", TTSWait: 3 * time.Second}

	t0 := time.Now()
	src, err := speakSource(context.Background(), cfg, "PELAN") // 4 potongan, jeda 0,4 dtk
	if err != nil {
		t.Fatal(err)
	}
	if d := time.Since(t0); d > time.Second {
		t.Fatalf("nunggu suara pertama kelamaan: %v", d)
	}
	n, firstAt := readAll(t, src)
	if firstAt > 900*time.Millisecond {
		t.Fatalf("audio pertama baru keluar %v (harusnya sebelum file lengkap ~1,2 dtk)", firstAt)
	}
	if sec := float64(n) / 16000; sec < 0.45 || sec > 0.8 {
		t.Fatalf("total audio %.2f dtk, harusnya ~0,6 (gak ada yang ilang)", sec)
	}

	// Koneksi putus di tengah: yang udah nyampe tetap diputer, terus selesai (gak nyangkut).
	src, err = speakSource(context.Background(), cfg, "PUTUS")
	if err != nil {
		t.Fatal(err)
	}
	n, _ = readAll(t, src)
	if n == 0 {
		t.Fatal("potongan yang udah nyampe harusnya tetap diputer")
	}
}

// Decoder streaming gua harus ngasilin suara yang sama kayak MP3File bawaan meowcaller.
func TestMP3StreamMatchesMeowcaller(t *testing.T) {
	needTools(t)
	mp3 := filepath.Join(t.TempDir(), "v.mp3")
	if out, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i",
		"sine=f=330:d=1.2:sample_rate=24000", "-af", "volume=0.5", "-ac", "1", "-b:a", "48k", mp3).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v %s", err, out)
	}
	ref, err := meowcaller.MP3File(mp3)
	if err != nil {
		t.Fatal(err)
	}
	var a []float32
	for {
		f, err := ref.ReadFrame()
		a = append(a, f...)
		if err != nil {
			break
		}
	}
	st := newMP3Stream(mp3)
	st.finish(nil)
	var b []float32
	for i := 0; i < 2000; i++ {
		f, err := st.ReadFrame()
		b = append(b, f...)
		if err != nil {
			break
		}
		if len(f) == 0 {
			time.Sleep(5 * time.Millisecond) // decoder belum sempat ngisi
		}
	}
	if d := len(a) - len(b); d < -meowcaller.FrameSamples || d > meowcaller.FrameSamples {
		t.Fatalf("panjang beda: meowcaller %d, stream %d", len(a), len(b))
	}
	n := min(len(a), len(b))
	var num, da, db float64
	for i := 0; i < n; i++ {
		num += float64(a[i]) * float64(b[i])
		da += float64(a[i]) * float64(a[i])
		db += float64(b[i]) * float64(b[i])
	}
	if corr := num / math.Sqrt(da*db); corr < 0.99 {
		t.Fatalf("suara beda dari decoder meowcaller (korelasi %.3f)", corr)
	}
}
