package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeSeg struct {
	text     string
	logprob  float64
	noSpeech float64
	compr    float64
	delay    time.Duration
	status   int
}

// fakeGroqSTT: jawaban verbose_json beda per model.
func fakeGroqSTT(t *testing.T, per map[string]fakeSeg) (*httptest.Server, *sync.Map) {
	formats := &sync.Map{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.ParseMultipartForm(10 << 20)
		m := r.FormValue("model")
		formats.Store(m, r.FormValue("response_format")+"|"+r.FormValue("language"))
		f, ok := per[m]
		if !ok {
			w.WriteHeader(404)
			return
		}
		if f.delay > 0 {
			select {
			case <-time.After(f.delay):
			case <-r.Context().Done():
				return
			}
		}
		if f.status != 0 {
			w.WriteHeader(f.status)
			w.Write([]byte(`{"error":{"message":"x"}}`))
			return
		}
		json.NewEncoder(w).Encode(map[string]any{
			"text": " " + f.text,
			"segments": []any{map[string]any{
				"start": 0, "end": 1.5, "text": f.text, "avg_logprob": f.logprob,
				"no_speech_prob": f.noSpeech, "compression_ratio": f.compr,
			}},
		})
	}))
	t.Cleanup(srv.Close)
	old := groqBase
	groqBase = srv.URL
	t.Cleanup(func() { groqBase = old })
	return srv, formats
}

var twoModels = []string{"whisper-large-v3", "whisper-large-v3-turbo"}

func TestHearPicksMostConfident(t *testing.T) {
	_, formats := fakeGroqSTT(t, map[string]fakeSeg{
		"whisper-large-v3":       {text: "Woy jelek jelek.", logprob: -0.2, compr: 1.1},
		"whisper-large-v3-turbo": {text: "Uy jilet jilet.", logprob: -0.7, compr: 1.1},
	})
	cfg := config{GroqKey: "k", STTModels: twoModels}
	h, err := hear(context.Background(), cfg, make([]float32, 16000))
	if err != nil || h.text != "Woy jelek jelek." || h.model != "whisper-large-v3" || h.unclear || h.silent {
		t.Fatalf("hear = %+v, %v", h, err)
	}
	if len(h.others) != 1 || h.others[0].text != "Uy jilet jilet." {
		t.Fatalf("others = %+v", h.others)
	}
	for _, m := range twoModels {
		if v, _ := formats.Load(m); v != "verbose_json|id" {
			t.Fatalf("%s: format/bahasa = %v", m, v)
		}
	}
}

func TestHearForeignAndUnclear(t *testing.T) {
	// huruf asing kalah walau logprob-nya lebih bagus
	fakeGroqSTT(t, map[string]fakeSeg{
		"whisper-large-v3":       {text: "Hvað hann?", logprob: -0.3},
		"whisper-large-v3-turbo": {text: "Apa an?", logprob: -0.6},
	})
	cfg := config{GroqKey: "k", STTModels: twoModels}
	h, _ := hear(context.Background(), cfg, make([]float32, 16000))
	if h.text != "Apa an?" || !h.unclear {
		t.Fatalf("harusnya pilih 'Apa an?' + kurang yakin: %+v", h)
	}
	th := thought{text: h.text, unclear: h.unclear}
	if th.userMsg() != "[suara kurang jelas] Apa an?" {
		t.Fatalf("userMsg = %q", th.userMsg())
	}
	// cuma ada yang asing → tetap dipakai tapi ditandain
	fakeGroqSTT(t, map[string]fakeSeg{"whisper-large-v3": {text: "Hvað hann?", logprob: -0.1}})
	cfg.STTModels = []string{"whisper-large-v3"}
	h, _ = hear(context.Background(), cfg, make([]float32, 16000))
	if !h.unclear {
		t.Fatalf("huruf asing harusnya kurang yakin: %+v", h)
	}
}

func TestHearSilent(t *testing.T) {
	fakeGroqSTT(t, map[string]fakeSeg{"whisper-large-v3-turbo": {text: "Terima kasih.", logprob: -1.3, noSpeech: 0.9}})
	cfg := config{GroqKey: "k", STTModels: []string{"whisper-large-v3-turbo"}}
	h, _ := hear(context.Background(), cfg, make([]float32, 16000))
	if !h.silent {
		t.Fatalf("harusnya dianggap hening: %+v", h)
	}
}

func TestHearOneModelFailsOrSlow(t *testing.T) {
	fakeGroqSTT(t, map[string]fakeSeg{
		"whisper-large-v3":       {status: 429},
		"whisper-large-v3-turbo": {text: "halo", logprob: -0.2},
	})
	cfg := config{GroqKey: "k", STTModels: twoModels}
	h, err := hear(context.Background(), cfg, make([]float32, 16000))
	if err != nil || h.text != "halo" || len(h.others) != 1 || h.others[0].err == nil {
		t.Fatalf("satu gagal → %+v, %v", h, err)
	}
	// model lambat gak ditungguin lebih dari sttExtraWait
	fakeGroqSTT(t, map[string]fakeSeg{
		"whisper-large-v3":       {text: "lambat", logprob: -0.01, delay: 3 * time.Second},
		"whisper-large-v3-turbo": {text: "cepet", logprob: -0.2},
	})
	t0 := time.Now()
	h, err = hear(context.Background(), cfg, make([]float32, 16000))
	if err != nil || h.text != "cepet" {
		t.Fatalf("lambat → %+v, %v", h, err)
	}
	if h.dur <= 0 {
		t.Fatalf("lama proses gak kecatat: %v", h.dur)
	}
	if d := time.Since(t0); d > sttExtraWait+time.Second {
		t.Fatalf("nunggu kelamaan: %v", d)
	}
	// semua gagal → error
	fakeGroqSTT(t, map[string]fakeSeg{"whisper-large-v3": {status: 500}, "whisper-large-v3-turbo": {status: 401}})
	if _, err := hear(context.Background(), cfg, make([]float32, 16000)); err == nil {
		t.Fatal("harusnya error")
	}
}

func TestSTTConfigAndHelpers(t *testing.T) {
	t.Setenv("CALL_STT_MODEL", "")
	if c := loadConfig(); strings.Join(c.STTModels, ",") != "whisper-large-v3,whisper-large-v3-turbo" {
		t.Fatalf("default = %v", c.STTModels)
	}
	t.Setenv("CALL_STT_MODEL", " whisper-large-v3-turbo ")
	if c := loadConfig(); strings.Join(c.STTModels, ",") != "whisper-large-v3-turbo" {
		t.Fatalf("satu model = %v", c.STTModels)
	}
	if foreignRatio("woy jelek") != 0 || foreignRatio("Hvað") == 0 || foreignRatio("123") != 0 {
		t.Fatal("foreignRatio salah")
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
	bad[24] = 0x44 // sample rate bukan 16k lagi
	if _, err := readWav16k(bad); err == nil || !strings.Contains(err.Error(), "mono") {
		t.Fatalf("WAV salah format harusnya ditolak: %v", err)
	}
	if _, err := readWav16k([]byte("bukan wav")); err == nil {
		t.Fatal("harusnya error")
	}
}

func TestCobaDengarWav(t *testing.T) {
	fakeGroqSTT(t, map[string]fakeSeg{
		"whisper-large-v3":       {text: "woy", logprob: -0.2},
		"whisper-large-v3-turbo": {text: "uy", logprob: -0.8},
	})
	p := t.TempDir() + "/r.wav"
	os.WriteFile(p, wavBytes(make([]float32, 8000)), 0o600)
	if code := cobaDengar(config{GroqKey: "k", STTModels: twoModels}, p); code != 0 {
		t.Fatalf("code=%d", code)
	}
}
