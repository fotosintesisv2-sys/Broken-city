package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/purpshell/meowcaller"
)

func frame(amp float64, hz float64, start int) []float32 {
	f := make([]float32, meowcaller.FrameSamples)
	for i := range f {
		f[i] = float32(amp * math.Sin(2*math.Pi*hz*float64(start+i)/meowcaller.SampleRate))
	}
	return f
}

// Hening → ngomong 1,2 dtk → hening: harus kepicu tepat 1 giliran, panjang wajar.
func TestVADOneUtterance(t *testing.T) {
	got := make(chan []float32, 4)
	old := startTurn
	startTurn = func(s *session, pcm []float32, sp *spec) { got <- pcm }
	defer func() { startTurn = old }()

	s := &session{}
	n := 0
	feed := func(amp float64, frames int) {
		for i := 0; i < frames; i++ {
			s.WriteFrame(frame(amp, 220, n*meowcaller.FrameSamples))
			n++
		}
	}
	feed(0.002, 20) // noise pelan
	feed(0.3, 20)   // ~1,2 dtk ngomong
	feed(0.002, 20) // hening
	select {
	case pcm := <-got:
		sec := float64(len(pcm)) / meowcaller.SampleRate
		if sec < 1.2 || sec > 2.4 {
			t.Fatalf("panjang giliran %.2fs, harusnya ~1,2s + preroll + ekor hening", sec)
		}
	case <-time.After(time.Second):
		t.Fatal("giliran gak kepicu")
	}
	// Selama busy (bot lagi proses), suara diabaikan.
	feed(0.3, 20)
	feed(0.002, 20)
	select {
	case <-got:
		t.Fatal("suara pas bot sibuk harusnya diabaikan")
	case <-time.After(100 * time.Millisecond):
	}
}

// Bunyi pendek (klik / batuk < 360 ms) gak dianggap omongan.
func TestVADIgnoresBlip(t *testing.T) {
	got := make(chan []float32, 1)
	old := startTurn
	startTurn = func(s *session, pcm []float32, sp *spec) { got <- pcm }
	defer func() { startTurn = old }()
	s := &session{}
	for i := 0; i < 10; i++ {
		s.WriteFrame(frame(0.002, 220, 0))
	}
	for i := 0; i < 3; i++ {
		s.WriteFrame(frame(0.3, 220, 0))
	}
	for i := 0; i < 20; i++ {
		s.WriteFrame(frame(0.002, 220, 0))
	}
	select {
	case <-got:
		t.Fatal("blip pendek harusnya diabaikan")
	case <-time.After(100 * time.Millisecond):
	}
}

func TestSplitForTTS(t *testing.T) {
	long := strings.Repeat("Ini kalimat yang lumayan panjang buat dites. ", 12)
	parts := splitForTTS(long, 180)
	if len(parts) < 2 {
		t.Fatalf("harusnya kepotong, dapet %d bagian", len(parts))
	}
	for _, p := range parts {
		if len([]rune(p)) > 180 || p == "" {
			t.Fatalf("bagian gak valid (%d char): %q", len([]rune(p)), p)
		}
	}
	if strings.Join(strings.Fields(strings.Join(parts, " ")), " ") != strings.Join(strings.Fields(long), " ") {
		t.Fatal("isi teks berubah setelah dipotong")
	}
}

func TestWhisperJunk(t *testing.T) {
	for _, s := range []string{"Terima kasih.", "terima kasih sudah menonton", "Thank you.", "..."} {
		if !whisperJunk.MatchString(s) {
			t.Errorf("%q harusnya dianggap sampah", s)
		}
	}
	for _, s := range []string{"Terima kasih, terus gimana caranya?", "Halo", "cuaca hari ini gimana"} {
		if whisperJunk.MatchString(s) {
			t.Errorf("%q harusnya bukan sampah", s)
		}
	}
}

func TestLoadEnv(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, ".env")
	os.WriteFile(p, []byte("# komentar\nWACALL_T1=abc\nWACALL_T2= spasi \nWACALL_T3=   # kosong\nWACALL_T4=\"kutip\" # catatan\n"), 0o600)
	for _, k := range []string{"WACALL_T1", "WACALL_T2", "WACALL_T3", "WACALL_T4"} {
		os.Unsetenv(k)
	}
	if got := loadEnv(filepath.Join(dir, "gak-ada"), p); got != p {
		t.Fatalf("file yang dipakai %q", got)
	}
	want := map[string]string{"WACALL_T1": "abc", "WACALL_T2": "spasi", "WACALL_T3": "", "WACALL_T4": "kutip"}
	for k, v := range want {
		if os.Getenv(k) != v {
			t.Errorf("%s = %q, harusnya %q", k, os.Getenv(k), v)
		}
	}
}

func TestNormNum(t *testing.T) {
	for in, want := range map[string]string{"6281234@s.whatsapp.net": "81234", "081234": "81234", "+62 812-34": "81234", "81234:5@s.whatsapp.net": "81234"} {
		if got := normNum(in); got != want {
			t.Errorf("normNum(%q) = %q, harusnya %q", in, got, want)
		}
	}
}

// Server palsu ala Groq: cek format request STT & chat + parsing jawabannya.
func TestGroqSTTAndChat(t *testing.T) {
	var gotModel, gotLang, gotPrompt string
	var gotWav int
	reply := `<think>mikir</think>{"tutup": true, "jawaban": "Teleponnya aku tutup."}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer k" {
			w.WriteHeader(401)
			return
		}
		switch r.URL.Path {
		case "/audio/transcriptions":
			r.ParseMultipartForm(10 << 20)
			gotModel, gotLang = r.FormValue("model"), r.FormValue("language")
			gotPrompt = r.FormValue("prompt")
			f, _, _ := r.FormFile("file")
			b, _ := io.ReadAll(f)
			gotWav = len(b)
			json.NewEncoder(w).Encode(map[string]string{"text": " halo bot "})
		case "/chat/completions":
			var body struct {
				Messages []chatMsg
				Model    string
			}
			json.NewDecoder(r.Body).Decode(&body)
			if body.Messages[0].Role != "system" || body.Messages[len(body.Messages)-1].Content != "halo bot" {
				w.WriteHeader(400)
				return
			}
			json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": reply}}}})
		}
	}))
	defer srv.Close()
	old := groqBase
	groqBase = srv.URL
	defer func() { groqBase = old }()

	cfg := config{GroqKey: "k", STTModels: []string{"whisper-x"}, ChatModel: "m", STTPrompt: "Woy, bang!"}
	pcm := make([]float32, meowcaller.SampleRate) // 1 dtk
	text, err := transcribe(context.Background(), cfg, pcm)
	if err != nil || text != "halo bot" {
		t.Fatalf("transcribe = %q, %v", text, err)
	}
	if gotModel != "whisper-x" || gotLang != "id" || gotPrompt != "Woy, bang!" || gotWav != 44+meowcaller.SampleRate*2 {
		t.Fatalf("request STT salah: model=%s lang=%s wav=%d", gotModel, gotLang, gotWav)
	}
	r, err := chat(context.Background(), cfg, "", []chatMsg{{Role: "user", Content: "halo bot"}})
	if err != nil || !r.Tutup || r.Jawaban != "Teleponnya aku tutup." {
		t.Fatalf("chat = %+v, %v", r, err)
	}
	// Model gak ngikutin JSON → teksnya dipakai sebagai jawaban biasa.
	reply = "Halo juga!"
	r, _ = chat(context.Background(), cfg, "", []chatMsg{{Role: "user", Content: "halo bot"}})
	if r.Tutup || r.Jawaban != "Halo juga!" {
		t.Fatalf("fallback teks = %+v", r)
	}
	// Key salah → pesan jelas.
	cfg.GroqKey = "salah"
	if _, err := transcribe(context.Background(), cfg, pcm); err == nil || !strings.Contains(err.Error(), "GROQ_KEY") {
		t.Fatalf("error key salah = %v", err)
	}
}

// TTS asli (Google) → frame 16 kHz yang bisa dikirim ke telepon. Butuh internet.
func TestSpeakSourceLive(t *testing.T) {
	if os.Getenv("WACALL_LIVE") == "" {
		t.Skip("set WACALL_LIVE=1 buat tes TTS asli")
	}
	text := "Halo, ini asisten bot. " + strings.Repeat("Kalimat ini dipakai buat ngetes potongan teks yang panjang. ", 5)
	src, err := speakSource(context.Background(), config{TTSLang: "id"}, text)
	if err != nil {
		t.Fatal(err)
	}
	q := src.(*seqSource)
	files := append([]string(nil), q.files...)
	if len(files) < 2 {
		t.Fatalf("harusnya >1 potongan TTS, dapet %d", len(files))
	}
	frames := 0
	for {
		f, err := src.ReadFrame()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if len(f) == 0 {
			t.Fatal("frame kosong")
		}
		frames += len(f)
	}
	sec := float64(frames) / meowcaller.SampleRate
	if sec < 8 {
		t.Fatalf("audio TTS cuma %.1fs", sec)
	}
	src.Close()
	for _, f := range files {
		if _, err := os.Stat(f); err == nil {
			t.Fatalf("file sementara %s belum dihapus", f)
		}
	}
	t.Logf("TTS %d potongan, %.1f dtk audio", len(files), sec)
}

func TestGreetingText(t *testing.T) {
	cases := []struct{ tpl, name, want string }{
		{"Halo {nama}, ada yang bisa aku bantu?", "Budi", "Halo Budi, ada yang bisa aku bantu?"},
		{"Halo {nama}, ada yang bisa aku bantu?", "", "Halo, ada yang bisa aku bantu?"},
		{"Hai, ini asisten.", "Budi", "Hai, ini asisten."},
	}
	for _, c := range cases {
		if got := greetingText(c.tpl, c.name); got != c.want {
			t.Errorf("greetingText(%q,%q)=%q want %q", c.tpl, c.name, got, c.want)
		}
	}
}

func TestNameClean(t *testing.T) {
	cases := map[string]string{
		"Budi 😎🔥":            "Budi",
		"  ~Unity_Enjoyer~ ": "Unity Enjoyer",
		"🔥🔥":                 "",
		"Ani-Lestari":        "Ani-Lestari",
	}
	for in, want := range cases {
		if got := nameClean(in); got != want {
			t.Errorf("nameClean(%q)=%q want %q", in, got, want)
		}
	}
}

// Kondisi kayak telepon beneran: frame panjangnya acak (ngikut RTP), ada
// noise latar lumayan (0,01), dan omongan pelan (0,05). Versi lama ambangnya
// ikut naik ngikutin rata-rata suara, jadi omongan pelan bisa gak kedeteksi.
func TestVADVariableFramesNoisyLine(t *testing.T) {
	got := make(chan []float32, 4)
	old := startTurn
	startTurn = func(s *session, pcm []float32, sp *spec) { got <- pcm }
	defer func() { startTurn = old }()

	s := &session{}
	sizes := []int{320, 960, 1280, 640, 960, 1920, 480}
	pos, k := 0, 0
	feed := func(amp float64, dur float64) {
		end := pos + int(dur*meowcaller.SampleRate)
		for pos < end {
			n := sizes[k%len(sizes)]
			k++
			f := make([]float32, n)
			for i := range f {
				f[i] = float32(amp * math.Sin(2*math.Pi*220*float64(pos+i)/meowcaller.SampleRate))
			}
			s.WriteFrame(f)
			pos += n
		}
	}
	feed(0.01, 3)   // 3 dtk noise latar
	feed(0.05, 1.5) // omongan pelan
	feed(0.01, 1.5) // noise lagi
	select {
	case pcm := <-got:
		sec := float64(len(pcm)) / meowcaller.SampleRate
		if sec < 1.5 || sec > 3 {
			t.Fatalf("panjang giliran %.2fs, harusnya ~1,5s + preroll + ekor", sec)
		}
	case <-time.After(time.Second):
		t.Fatalf("omongan pelan di jalur berisik gak kedeteksi (ambang %.4f)", s.threshold())
	}
}

// Model "mikir" yang kehabisan token ngasih content kosong: harus jadi error
// (biar bot bilang maaf), bukan jawaban kosong yang bikin bot diam aja.
func TestChatEmptyContentIsError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]string{"content": ""}, "finish_reason": "length"}}})
	}))
	defer srv.Close()
	old := groqBase
	groqBase = srv.URL
	defer func() { groqBase = old }()
	_, err := chat(context.Background(), config{GroqKey: "k", ChatModel: "m"}, "", []chatMsg{{Role: "user", Content: "x"}})
	if err == nil || !strings.Contains(err.Error(), "finish_reason=length") {
		t.Fatalf("err = %v, harusnya error kosong + finish_reason", err)
	}
}

func TestWaktuID(t *testing.T) {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		t.Fatal(err)
	}
	got := waktuID(time.Date(2026, 12, 8, 15, 4, 0, 0, loc))
	if want := "Selasa, 8 Desember 2026, jam 15.04 WIB"; got != want {
		t.Fatalf("waktuID = %q, want %q", got, want)
	}
	t.Setenv("CALL_TZ", "Asia/Makassar")
	if l := loadTZ(); l.String() != "Asia/Makassar" {
		t.Fatalf("CALL_TZ gak kepakai: %s", l)
	}
	t.Setenv("CALL_TZ", "")
	t.Setenv("TZ", "")
	if l := loadTZ(); l.String() != "Asia/Jakarta" {
		t.Fatalf("default harusnya Asia/Jakarta, dapet %s", l)
	}
}

// gpt-oss dapet reasoning_effort + include_reasoning=false; model lain enggak
// (param itu bikin error 400 di model yang gak dukung).
func TestChatReasoningParams(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = nil
		json.NewDecoder(r.Body).Decode(&got)
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": `{"tutup":false,"jawaban":"ok"}`}}}})
	}))
	defer srv.Close()
	old := groqBase
	groqBase = srv.URL
	defer func() { groqBase = old }()
	h := []chatMsg{{Role: "user", Content: "x"}}
	chat(context.Background(), config{ChatModel: "openai/gpt-oss-120b", Reasoning: "low"}, "", h)
	if got["reasoning_effort"] != "low" || got["include_reasoning"] != false {
		t.Fatalf("gpt-oss: %v", got)
	}
	chat(context.Background(), config{ChatModel: "llama-3.3-70b-versatile", Reasoning: "low"}, "", h)
	if _, ok := got["reasoning_effort"]; ok {
		t.Fatalf("llama gak boleh dapet reasoning_effort: %v", got)
	}
	if _, ok := got["include_reasoning"]; ok {
		t.Fatalf("llama gak boleh dapet include_reasoning: %v", got)
	}
}

// Potongan TTS diunduh barengan tapi urutannya tetap.
func TestSpeakSourceParallelOrder(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(150 * time.Millisecond) // tiap potongan 150 ms
		w.Write(make([]byte, 300))
	}))
	defer srv.Close()
	old := ttsBase
	ttsBase = srv.URL
	defer func() { ttsBase = old }()
	text := strings.Repeat("satu ", 40) + ". " + strings.Repeat("dua ", 40)
	if n := len(splitForTTS(text, 180)); n < 2 {
		t.Fatalf("teks tes cuma %d potongan", n)
	}
	t0 := time.Now()
	_, err := speakSource(context.Background(), config{TTSLang: "id"}, text)
	// mp3 palsu (nol semua) boleh gagal di-decode; yang dicek cuma gak serial & gak panik.
	_ = err
	if d := time.Since(t0); d > 280*time.Millisecond {
		t.Fatalf("unduh TTS masih satu-satu? %v", d)
	}
}

// Sapaan: kalau pas waktunya penelepon lagi bersuara tapi cuma bunyi pendek,
// sapaan tetap diucapin belakangan (dulu: kelewat selamanya → bot diam aja).
func TestGreetRetriesAfterBlip(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := &session{app: &app{cfg: config{Greeting: "Halo {nama}"}}, ctx: ctx, inSpeech: true, name: "Budi"}
	s.greet()
	s.mu.Lock()
	if s.greeted || s.saidHi {
		t.Fatal("pas penelepon bersuara, sapaan harus ditunda, bukan ditandai beres")
	}
	s.inSpeech = false
	s.ending = true // biar retry-nya gak beneran manggil TTS di tes
	s.mu.Unlock()
	if !strings.Contains(s.systemExtra(), `BELUM nyapa: buka jawaban ini dengan "Yo Budi,"`) {
		t.Fatalf("AI harus disuruh nyapa kalau belum: %s", s.systemExtra())
	}
	s.mu.Lock()
	s.saidHi = true
	s.mu.Unlock()
	if !strings.Contains(s.systemExtra(), "jangan buka jawaban pakai") {
		t.Fatal("abis nyapa, AI harus dilarang halo lagi")
	}
}

func TestPromptEcho(t *testing.T) {
	p := "Woy, bang! Halo, gimana nih? Gak tau sih, coba dong. Oke, makasih ya."
	for text, want := range map[string]bool{
		p:                              true,
		"Woy, bang! Halo, gimana nih?": true,
		"Oke, makasih ya.":             false, // omongan wajar, jangan dibuang
		"Woy":                          false,
		"jam berapa sekarang":          false,
	} {
		if got := promptEcho(p, text); got != want {
			t.Errorf("promptEcho(%q) = %v, want %v", text, got, want)
		}
	}
	if promptEcho("", "apa aja yang panjangnya lebih dari dua lima") {
		t.Error("prompt kosong gak boleh nyaring apa-apa")
	}
}

// Proses duluan: diam 400 ms → STT+AI mulai; lanjut ngomong → dibatalin;
// diam 800 ms → hasil proses terakhir (yang dengerin SEMUA omongan) yang dipakai.
func TestSpeculativeTurn(t *testing.T) {
	type call struct {
		ctx context.Context
		n   int
	}
	var mu sync.Mutex
	var calls []call
	oldThink, oldTurn := thinkFn, startTurn
	defer func() { thinkFn, startTurn = oldThink, oldTurn }()
	thinkFn = func(s *session, ctx context.Context, pcm []float32) thought {
		mu.Lock()
		calls = append(calls, call{ctx, len(pcm)})
		mu.Unlock()
		<-time.After(20 * time.Millisecond)
		return thought{text: fmt.Sprintf("n=%d", len(pcm))}
	}
	got := make(chan *spec, 2)
	gotPCM := make(chan int, 2)
	startTurn = func(s *session, pcm []float32, sp *spec) { gotPCM <- len(pcm); got <- sp }

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := &session{app: &app{}, ctx: ctx}
	pos := 0
	feed := func(amp, dur float64) {
		end := pos + int(dur*meowcaller.SampleRate)
		for pos < end {
			f := make([]float32, 960)
			for i := range f {
				f[i] = float32(amp * math.Sin(2*math.Pi*220*float64(pos+i)/meowcaller.SampleRate))
			}
			s.WriteFrame(f)
			pos += 960
		}
	}
	feed(0.002, 1)
	feed(0.3, 1)               // ngomong
	feed(0.002, .5)            // jeda 0,5 dtk → proses duluan #1 mulai
	for i := 0; i < 100; i++ { // goroutine-nya butuh waktu buat mulai
		mu.Lock()
		n := len(calls)
		mu.Unlock()
		if n > 0 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	mu.Lock()
	if len(calls) != 1 {
		mu.Unlock()
		t.Fatalf("abis diam 0,5 dtk harusnya proses duluan mulai, calls=%d", len(calls))
	}
	first := calls[0]
	mu.Unlock()
	feed(0.3, .6)  // lanjut ngomong → #1 harus dibatalin
	feed(0.002, 1) // beneran selesai
	select {
	case sp := <-got:
		n := <-gotPCM
		if first.ctx.Err() == nil {
			t.Fatal("proses duluan #1 harusnya dibatalin pas penelepon lanjut ngomong")
		}
		if sp == nil {
			t.Fatal("giliran akhir harusnya bawa hasil proses duluan #2")
		}
		<-sp.done
		mu.Lock()
		last := calls[len(calls)-1]
		mu.Unlock()
		if len(calls) != 2 || sp.res.text != fmt.Sprintf("n=%d", last.n) || last.n <= first.n {
			t.Fatalf("calls=%d res=%q last=%d first=%d", len(calls), sp.res.text, last.n, first.n)
		}
		// audio yang diproses = semua omongan, cuma kurang ekor hening (≤ 0,8 dtk)
		if n-last.n > endSilSamp {
			t.Fatalf("proses duluan ketinggalan audio: full=%d spec=%d", n, last.n)
		}
	case <-time.After(time.Second):
		t.Fatal("giliran gak kepicu")
	}
}

func TestEnvKeepAndGaya(t *testing.T) {
	t.Setenv("CALL_STT_PROMPT", "")
	if c := loadConfig(); c.STTPrompt != "" {
		t.Fatalf("CALL_STT_PROMPT= (kosong) harusnya matiin prompt, dapet %q", c.STTPrompt)
	}
	os.Unsetenv("CALL_STT_PROMPT")
	if c := loadConfig(); c.STTPrompt != defaultSTTPrompt {
		t.Fatalf("default prompt gak kepakai: %q", c.STTPrompt)
	}
	var sys string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b struct{ Messages []chatMsg }
		json.NewDecoder(r.Body).Decode(&b)
		sys = b.Messages[0].Content
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": `{"tutup":false,"jawaban":"hahaha"}`}}}})
	}))
	defer srv.Close()
	old := groqBase
	groqBase = srv.URL
	defer func() { groqBase = old }()
	h := []chatMsg{{Role: "user", Content: "x"}}
	chat(context.Background(), config{}, "", h)
	if !strings.Contains(sys, `"jilet" itu aslinya "jelek"`) || !strings.Contains(sys, "Jangan pernah nutup gara-gara kata hasil TEBAKANMU") {
		t.Fatalf("aturan nebak salah dengar gak ada di prompt: %s", sys)
	}
	if !strings.Contains(sys, "sarkas") || strings.Contains(sys, "{gaya}") {
		t.Fatalf("gaya default gak masuk: %s", sys)
	}
	chat(context.Background(), config{Gaya: "Gayamu: kalem dan formal."}, "", h)
	if !strings.Contains(sys, "kalem dan formal") || strings.Contains(sys, "sarkas") {
		t.Fatalf("CALL_GAYA gak kepakai: %s", sys)
	}
}

// HP penelepon berhenti ngirim paket pas dia diam (DTX), jadi WriteFrame gak
// kepanggil. Akhir omongan harus tetap ketahuan dari jam (tick), bukan nunggu paket.
func TestEndOfTurnByWallClockWhenPacketsStop(t *testing.T) {
	oldThink, oldTurn := thinkFn, startTurn
	defer func() { thinkFn, startTurn = oldThink, oldTurn }()
	thinkFn = func(s *session, ctx context.Context, pcm []float32) thought { return thought{text: "ok"} }
	got := make(chan *spec, 1)
	startTurn = func(s *session, pcm []float32, sp *spec) { got <- sp }

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := &session{app: &app{}, ctx: ctx}
	for i := 0; i < 10; i++ {
		s.WriteFrame(frame(0.002, 220, i*960))
	}
	for i := 10; i < 25; i++ { // ~0,9 dtk ngomong, terus paket BERHENTI
		s.WriteFrame(frame(0.3, 220, i*960))
	}
	s.mu.Lock()
	last := s.lastLoud
	s.mu.Unlock()

	s.tick(last.Add(200 * time.Millisecond))
	s.mu.Lock()
	if s.spec != nil || !s.inSpeech {
		s.mu.Unlock()
		t.Fatal("200 ms diam: belum boleh ngapa-ngapain")
	}
	s.mu.Unlock()

	s.tick(last.Add(450 * time.Millisecond))
	s.mu.Lock()
	if s.spec == nil {
		s.mu.Unlock()
		t.Fatal("450 ms diam (tanpa paket): proses duluan harusnya mulai")
	}
	s.mu.Unlock()

	s.tick(last.Add(850 * time.Millisecond))
	select {
	case sp := <-got:
		if sp == nil {
			t.Fatal("hasil proses duluan harusnya kepakai")
		}
		<-sp.done // tunggu goroutine-nya kelar sebelum thinkFn dibalikin
	case <-time.After(time.Second):
		t.Fatal("850 ms diam tanpa paket: giliran harusnya selesai")
	}
}

// Omongan yang mulai pas bot masih sibuk: awalnya (300 ms terakhir) ikut kebawa.
func TestPrerollKeptWhileBusy(t *testing.T) {
	got := make(chan []float32, 1)
	old := startTurn
	startTurn = func(s *session, pcm []float32, sp *spec) { got <- pcm }
	defer func() { startTurn = old }()
	s := &session{busy: true}
	for i := 0; i < 10; i++ { // penelepon udah mulai "uuuu" pas bot masih ngomong
		s.WriteFrame(frame(0.3, 220, i*960))
	}
	s.listen()
	for i := 10; i < 30; i++ {
		s.WriteFrame(frame(0.3, 220, i*960))
	}
	for i := 30; i < 50; i++ {
		s.WriteFrame(frame(0.002, 220, i*960))
	}
	select {
	case pcm := <-got:
		// preroll 0,3 + ngomong 1,2 + ekor hening 0,8 = 2,3 dtk (tanpa preroll: ~2,0)
		if sec := float64(len(pcm)) / meowcaller.SampleRate; sec < 2.2 {
			t.Fatalf("awal omongan kepotong: cuma %.2f dtk", sec)
		}
	case <-time.After(time.Second):
		t.Fatal("giliran gak kepicu")
	}
}
