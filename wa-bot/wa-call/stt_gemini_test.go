package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/purpshell/meowcaller"
)

func resetGemini() {
	geminiState.mu.Lock()
	geminiState.fails, geminiState.offUntil = 0, time.Time{}
	geminiState.mu.Unlock()
}

// fakeGemini: server palsu /v1beta/interactions. mode: "ok", "500", "lambat", "429".
func fakeGemini(t *testing.T, mode *atomic.Value, got *map[string]any) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1beta/interactions" || r.Method != "POST" || r.Header.Get("x-goog-api-key") != "gk" {
			w.WriteHeader(404)
			return
		}
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		if got != nil {
			*got = body
		}
		switch mode.Load().(string) {
		case "500":
			w.WriteHeader(500)
			w.Write([]byte(`{"error":{"message":"internal"}}`))
		case "429":
			w.WriteHeader(429)
			w.Write([]byte(`{"error":{"message":"quota"}}`))
		case "lambat":
			select {
			case <-time.After(2 * time.Second):
			case <-r.Context().Done():
			}
		case "outputs":
			w.Write([]byte(`{"status":"completed","outputs":[{"type":"text","text":"halo dari outputs"}]}`))
		case "kosong":
			w.Write([]byte(`{"status":"completed","steps":[{"type":"model_output","content":[{"type":"text","text":""}]}]}`))
		default:
			w.Write([]byte(`{"id":"interactions/x","status":"completed","steps":[{"type":"user_input"},{"type":"model_output","content":[{"type":"text","text":" Woy jelek, jelek. "}]}]}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func fakeWhisper(t *testing.T, hits *atomic.Int32) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		json.NewEncoder(w).Encode(map[string]string{"text": "dari whisper"})
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestGeminiRequestAndParse(t *testing.T) {
	resetGemini()
	var mode atomic.Value
	mode.Store("ok")
	var got map[string]any
	g := fakeGemini(t, &mode, &got)
	oldG := geminiBase
	geminiBase = g.URL
	defer func() { geminiBase = oldG }()

	cfg := config{STT: "gemini", GeminiKey: "gk", GeminiSTTModel: "gemini-3.5-transcribe", STTKata: []string{"woy", "jelek"}, STTWait: time.Second}
	pcm := make([]float32, meowcaller.SampleRate/2)
	text, by, err := hear(context.Background(), cfg, pcm, nameHints("Mandala"))
	if err != nil || by != "Gemini" || text != "Woy jelek, jelek." {
		t.Fatalf("hear = %q %q %v", text, by, err)
	}
	if got["model"] != "gemini-3.5-transcribe" {
		t.Fatalf("model = %v", got["model"])
	}
	in := got["input"].([]any)[0].(map[string]any)
	wav, _ := base64.StdEncoding.DecodeString(in["data"].(string))
	if in["type"] != "audio" || in["mime_type"] != "audio/wav" || len(wav) != 44+len(pcm)*2 || string(wav[:4]) != "RIFF" {
		t.Fatalf("input audio salah: type=%v mime=%v len=%d", in["type"], in["mime_type"], len(wav))
	}
	tc := got["generation_config"].(map[string]any)["transcription_config"].(map[string]any)
	b, _ := json.Marshal(tc)
	if string(b) != `{"custom_vocabulary":["woy","jelek","Mandala"],"language_codes":["id-ID"]}` {
		t.Fatalf("transcription_config = %s", b)
	}

	mode.Store("outputs")
	if text, _, _ := hear(context.Background(), cfg, pcm, nil); text != "halo dari outputs" {
		t.Fatalf("outputs = %q", text)
	}
	mode.Store("kosong")
	if text, _, err := hear(context.Background(), cfg, pcm, nil); text != "" || err != nil {
		t.Fatalf("kosong = %q %v", text, err)
	}
	if _, err := parseGeminiText([]byte(`{"foo":1}`)); err == nil || !strings.Contains(err.Error(), "gak dikenal") {
		t.Fatalf("bentuk aneh = %v", err)
	}
}

// Gemini error / kelamaan → kalimat itu pakai Whisper; gagal 2x → Gemini istirahat.
func TestGeminiFallsBackToWhisper(t *testing.T) {
	resetGemini()
	defer resetGemini()
	var mode atomic.Value
	mode.Store("500")
	g := fakeGemini(t, &mode, nil)
	var whisperHits atomic.Int32
	wsrv := fakeWhisper(t, &whisperHits)
	oldG, oldW := geminiBase, groqBase
	geminiBase, groqBase = g.URL, wsrv.URL
	defer func() { geminiBase, groqBase = oldG, oldW }()

	cfg := config{STT: "gemini", GeminiKey: "gk", GroqKey: "k", GeminiSTTModel: "m", STTModel: "w", STTWait: 300 * time.Millisecond}
	pcm := make([]float32, 1600)
	text, by, err := hear(context.Background(), cfg, pcm, nil)
	if err != nil || by != "Whisper" || text != "dari whisper" {
		t.Fatalf("500 → %q %q %v", text, by, err)
	}
	mode.Store("lambat")
	t0 := time.Now()
	text, by, err = hear(context.Background(), cfg, pcm, nil)
	if err != nil || by != "Whisper" || text != "dari whisper" {
		t.Fatalf("lambat → %q %q %v", text, by, err)
	}
	if d := time.Since(t0); d > time.Second {
		t.Fatalf("nunggu Gemini kelamaan: %v", d)
	}
	// udah gagal 2x → Gemini diistirahatin, langsung Whisper
	mode.Store("ok")
	if _, by, _ := hear(context.Background(), cfg, pcm, nil); by != "Whisper" {
		t.Fatalf("harusnya Gemini lagi istirahat, dipakai: %s", by)
	}
	resetGemini()
	if _, by, _ := hear(context.Background(), cfg, pcm, nil); by != "Gemini" {
		t.Fatalf("abis istirahat harusnya Gemini lagi, dipakai: %s", by)
	}
	if whisperHits.Load() != 3 {
		t.Fatalf("whisper dipanggil %d kali", whisperHits.Load())
	}
	// CALL_STT=groq → gak nyentuh Gemini
	cfg.STT = "groq"
	if _, by, _ := hear(context.Background(), cfg, pcm, nil); by != "Whisper" {
		t.Fatalf("CALL_STT=groq tapi pakai %s", by)
	}
}

func TestGeminiErrors(t *testing.T) {
	if err := geminiErr(429, []byte(`{"error":{"message":"quota"}}`)); !strings.Contains(err.Error(), "limit gratis") {
		t.Fatal(err)
	}
	if err := geminiErr(400, []byte(`{"error":{"message":"API key not valid. Please pass a valid API key."}}`)); !strings.Contains(err.Error(), "GEMINI_API_KEY") {
		t.Fatal(err)
	}
	if err := geminiErr(400, []byte(`{"error":{"message":"Invalid value at 'input'"}}`)); !strings.Contains(err.Error(), "Invalid value") {
		t.Fatal(err)
	}
	if err := geminiErr(403, []byte(`[{"error":{"code":403,"message":"Permission denied on the service."}}]`)); !strings.Contains(err.Error(), "Permission denied") {
		t.Fatal(err)
	}
	if h := nameHints("+62 812-3456"); h != nil {
		t.Fatalf("nomor jangan jadi kosakata: %v", h)
	}
	if got := splitKata(" woy, ,jelek,,"); len(got) != 2 || got[0] != "woy" || got[1] != "jelek" {
		t.Fatalf("splitKata = %v", got)
	}
}

func TestGeminiConfig(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "")
	t.Setenv("CALL_STT", "")
	if c := loadConfig(); c.STT != "groq" {
		t.Fatalf("tanpa key STT = %s", c.STT)
	}
	t.Setenv("GEMINI_API_KEY", "gk")
	c := loadConfig()
	if c.STT != "gemini" || c.GeminiSTTModel != "gemini-3.5-transcribe" || len(c.STTKata) == 0 || c.STTWait != 4*time.Second {
		t.Fatalf("config = %+v", c)
	}
	t.Setenv("CALL_STT", "groq")
	if c := loadConfig(); c.STT != "groq" {
		t.Fatalf("CALL_STT=groq diabaikan: %s", c.STT)
	}
	t.Setenv("CALL_STT", "")
	t.Setenv("CALL_STT_KATA", "")
	if c := loadConfig(); len(c.STTKata) != 0 {
		t.Fatalf("CALL_STT_KATA kosong harusnya mati: %v", c.STTKata)
	}
}

func TestReadWav16kRoundTrip(t *testing.T) {
	pcm := []float32{0, 0.5, -0.5, 0.25}
	got, err := readWav16k(wavBytes(pcm))
	if err != nil || len(got) != len(pcm) {
		t.Fatalf("readWav16k = %v, %v", got, err)
	}
	for i := range pcm {
		if d := got[i] - pcm[i]; d > 0.001 || d < -0.001 {
			t.Fatalf("sampel %d: %v vs %v", i, got[i], pcm[i])
		}
	}
	bad := wavBytes(pcm)
	bad[24] = 0x44 // sample rate diubah → 16k bukan lagi
	if _, err := readWav16k(bad); err == nil || !strings.Contains(err.Error(), "mono") {
		t.Fatalf("WAV salah format harusnya ditolak: %v", err)
	}
	if _, err := readWav16k([]byte("bukan wav")); err == nil {
		t.Fatal("harusnya error")
	}
}

func TestCobaDengarWav(t *testing.T) {
	resetGemini()
	var mode atomic.Value
	mode.Store("ok")
	g := fakeGemini(t, &mode, nil)
	var hits atomic.Int32
	w := fakeWhisper(t, &hits)
	oldG, oldW := geminiBase, groqBase
	geminiBase, groqBase = g.URL, w.URL
	defer func() { geminiBase, groqBase = oldG, oldW }()
	p := t.TempDir() + "/r.wav"
	os.WriteFile(p, wavBytes(make([]float32, 8000)), 0o600)
	cfg := config{GeminiKey: "gk", GroqKey: "k", GeminiSTTModel: "m", STTModel: "w"}
	if code := cobaDengar(cfg, p); code != 0 || hits.Load() != 1 {
		t.Fatalf("code=%d whisper=%d", code, hits.Load())
	}
}
