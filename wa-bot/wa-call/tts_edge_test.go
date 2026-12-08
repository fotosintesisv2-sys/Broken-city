package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Modul edge_tts palsu: tes helper + sambungan Go tanpa internet.
const fakeEdgeTTS = `import os
__version__ = "fake-1"
class Communicate:
    def __init__(self, text, voice, *, rate="+0%", pitch="+0Hz"):
        if text == "GAGAL":
            raise ValueError("ditolak server")
        self.args = (text, voice, rate, pitch)
    async def save(self, out):
        if self.args[0] == "LAMBAT":
            import asyncio
            await asyncio.sleep(3)
        with open(os.environ["FAKE_MP3"], "rb") as f, open(out, "wb") as o:
            o.write(f.read())
        with open(out + ".args", "w") as a:
            a.write("|".join(self.args))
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
	out := filepath.Join(t.TempDir(), "a.mp3")
	if err := e.synth(context.Background(), cfg, `Yo "Budi", heh`, out, 5*time.Second); err != nil {
		t.Fatal(err)
	}
	args, _ := os.ReadFile(out + ".args")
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
