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
	defer func() { e.mu.Lock(); e.killLocked(); e.mu.Unlock() }()
	if e.version != "fake-1" {
		t.Fatalf("versi = %q", e.version)
	}
	old := edgeEng
	edgeEng = e
	defer func() { edgeEng = old }()

	cfg := config{TTS: "edge", TTSVoice: "id-ID-ArdiNeural", TTSRate: "+20%", TTSPitch: "-15Hz", TTSLang: "id"}
	out := filepath.Join(t.TempDir(), "a.mp3")
	if err := e.synth(context.Background(), cfg, `Yo "Budi", heh`, out); err != nil {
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

	// Helper mati di tengah jalan → kalimat berikutnya tetap jadi (dijalanin ulang).
	e.mu.Lock()
	e.cmd.Process.Kill()
	dead := e.dead
	e.mu.Unlock()
	select {
	case <-dead:
	case <-time.After(5 * time.Second):
		t.Fatal("helper gak mati")
	}
	if err := e.synth(context.Background(), cfg, "lagi", filepath.Join(t.TempDir(), "b.mp3")); err != nil {
		t.Fatalf("abis helper mati harusnya dijalanin ulang: %v", err)
	}
}

// Edge nolak → kalimat itu pakai Google, telepon gak diam.
func TestEdgeFailureFallsBackToGoogle(t *testing.T) {
	mp3 := fakeEdgeEnv(t)
	e := &edgeTTS{py: "python3"}
	if err := e.start(); err != nil {
		t.Fatal(err)
	}
	defer func() { e.mu.Lock(); e.killLocked(); e.mu.Unlock() }()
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

	cfg := config{TTS: "edge", TTSVoice: "v", TTSRate: "+0%", TTSPitch: "+0Hz", TTSLang: "id"}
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
