// wa-call — AI yang ngangkat telepon WhatsApp.
//
// Jalan sebagai perangkat tertaut KEDUA di nomor bot (bot Baileys tetap jalan
// seperti biasa). Kalau ada yang nelpon: diangkat, disapa, penelepon ngomong →
// suaranya diubah jadi teks (Groq Whisper) → dijawab AI (Groq) → jawabannya
// diucapkan (Google TTS) ke dalam telepon. Kalau AI menilai penelepon mengancam /
// merencanakan kekerasan nyata, bot ngucapin kalimat penutup lalu menutup
// telepon dan memblokir nomor itu sementara.
//
// Telepon WhatsApp di sini pakai library meowcaller (implementasi VoIP WhatsApp
// Web tidak resmi).
//
//	go build -o wa-call .
//	./wa-call -pair 628xxxxxxxxxx   # sekali, buat login (kode pairing)
//	./wa-call                       # jalan biasa
package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata" // data zona waktu ikut di binary (Android gak selalu kebaca)

	"github.com/polymorfa/hypermeow"
	"github.com/polymorfa/hypermeow/store"
	"github.com/polymorfa/hypermeow/store/sqlstore"
	"github.com/polymorfa/hypermeow/types"
	"github.com/polymorfa/hypermeow/types/events"
	waLog "github.com/polymorfa/hypermeow/util/log"
	"github.com/purpshell/meowcaller"
	"github.com/rs/zerolog"
	_ "modernc.org/sqlite" // driver sqlite Go murni (tanpa CGO) — jalan di Termux
)

// ── konfigurasi (.env) ───────────────────────────────────────

type config struct {
	GroqKey   string
	ChatModel string
	STTModel  string
	STTPrompt string
	Gaya      string
	Allow     map[string]bool // kosong = semua boleh nelpon
	BlockFor  time.Duration
	MaxCall   time.Duration
	Greeting  string
	GreetWait time.Duration
	SaveDir   string
	DBPath    string
	TTSLang   string
	TTS       string // "edge" (natural) atau "google"
	TTSVoice  string
	TTSRate   string
	TTSPitch  string
	TTSWait   time.Duration // maksimal nunggu suara Edge sebelum pindah ke Google
	Python    string
	TZ        *time.Location
	Reasoning string
	// suara→teks pakai Gemini (stt_gemini.go)
	STT            string // "gemini" atau "groq"
	GeminiKey      string
	GeminiSTTModel string
	STTKata        []string
	STTWait        time.Duration
}

// loadEnv baca file KEY=VALUE (format .env bot). Variabel yang sudah ada di
// environment tidak ditimpa.
func loadEnv(paths ...string) string {
	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(b), "\n") {
			line = strings.TrimSpace(strings.TrimSuffix(line, "\r"))
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			k = strings.TrimSpace(k)
			v = strings.TrimSpace(v)
			if i := strings.Index(v, " #"); i >= 0 { // komentar di belakang nilai
				v = strings.TrimSpace(v[:i])
			} else if strings.HasPrefix(v, "#") {
				v = ""
			}
			v = strings.Trim(v, `"'`)
			if _, exists := os.LookupEnv(k); !exists {
				os.Setenv(k, v)
			}
		}
		return p
	}
	return ""
}

func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// envKeep: kayak envOr, tapi kalau variabelnya ADA walau kosong (CALL_X=),
// nilai kosong itu yang dipakai (buat matiin fitur).
func envKeep(k, def string) string {
	if v, ok := os.LookupEnv(k); ok {
		return strings.TrimSpace(v)
	}
	return def
}

func envMinutes(k string, def int) time.Duration {
	n, err := strconv.Atoi(envOr(k, strconv.Itoa(def)))
	if err != nil || n <= 0 {
		n = def
	}
	return time.Duration(n) * time.Minute
}

func envMillis(k string, def int) time.Duration {
	n, err := strconv.Atoi(envOr(k, strconv.Itoa(def)))
	if err != nil || n < 0 {
		n = def
	}
	return time.Duration(n) * time.Millisecond
}

// normNum: buang @domain, :device, non-digit, dan awalan 0/62 → bentuk "8xxx".
func normNum(s string) string {
	if i := strings.IndexAny(s, "@:"); i >= 0 {
		s = s[:i]
	}
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	n := b.String()
	n = strings.TrimPrefix(n, "62")
	return strings.TrimPrefix(n, "0")
}

// loadTZ: zona waktu buat ngasih tau AI jam sekarang. CALL_TZ (mis. Asia/Makassar)
// > TZ dari sistem > WIB (Asia/Jakarta).
func loadTZ() *time.Location {
	for _, name := range []string{os.Getenv("CALL_TZ"), os.Getenv("TZ"), "Asia/Jakarta"} {
		if name == "" {
			continue
		}
		if loc, err := time.LoadLocation(name); err == nil {
			return loc
		}
		fmt.Printf("⚠️ zona waktu %q gak dikenal, dilewati\n", name)
	}
	return time.UTC
}

var (
	hariID  = [...]string{"Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"}
	bulanID = [...]string{"Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"}
)

// waktuID: "Selasa, 8 Desember 2026, jam 15.24 WIB"
func waktuID(t time.Time) string {
	return fmt.Sprintf("%s, %d %s %d, jam %02d.%02d %s", hariID[t.Weekday()], t.Day(), bulanID[t.Month()-1], t.Year(), t.Hour(), t.Minute(), t.Format("MST"))
}

func loadConfig() config {
	c := config{
		GroqKey:   envOr("GROQ_KEY", ""),
		ChatModel: envOr("CALL_MODEL", envOr("GROQ_MODEL", "openai/gpt-oss-120b")),
		// turbo: dites ke rekaman telepon asli, large-v3 gak lebih bener (malah
		// "jelik" di satu percobaan), sedangkan turbo lebih cepet.
		STTModel:  envOr("CALL_STT_MODEL", "whisper-large-v3-turbo"),
		STTPrompt: envKeep("CALL_STT_PROMPT", defaultSTTPrompt),
		Gaya:      os.Getenv("CALL_GAYA"),
		Allow:     map[string]bool{},
		BlockFor:  envMinutes("CALL_BLOCK_MIN", 60),
		MaxCall:   envMinutes("CALL_MAX_MIN", 10),
		Greeting:  envOr("CALL_GREETING", "Yo {nama}. Ada apa?"),
		GreetWait: envMillis("CALL_GREET_DELAY_MS", 2000),
		SaveDir:   envOr("CALL_REKAM_DIR", ""),
		DBPath:    envOr("CALL_DB", "wa-call.db"),
		TTSLang:   envOr("CALL_TTS_LANG", "id"),
		TTS:       strings.ToLower(envOr("CALL_TTS", "edge")),
		TTSVoice:  envOr("CALL_TTS_VOICE", "id-ID-ArdiNeural"),
		TTSRate:   envOr("CALL_TTS_RATE", "+20%"),
		TTSPitch:  envOr("CALL_TTS_PITCH", "-15Hz"),
		TTSWait:   envMillis("CALL_TTS_TIMEOUT_MS", 3000), // nunggu potongan suara PERTAMA
		Python:    envOr("CALL_PYTHON", "python3"),
		TZ:        loadTZ(),
		Reasoning: envOr("CALL_REASONING", "low"),

		GeminiKey:      envOr("GEMINI_API_KEY", ""),
		GeminiSTTModel: envOr("CALL_GEMINI_STT_MODEL", "gemini-3.5-transcribe"),
		STTKata:        splitKata(envKeep("CALL_STT_KATA", defaultSTTKata)),
		STTWait:        envMillis("CALL_STT_TIMEOUT_MS", 4000),
	}
	// Ada GEMINI_API_KEY → dengerin pakai Gemini, kecuali CALL_STT=groq.
	c.STT = "groq"
	if c.GeminiKey != "" {
		c.STT = "gemini"
	}
	c.STT = strings.ToLower(envOr("CALL_STT", c.STT))
	for _, n := range strings.Split(envOr("CALL_ALLOW", ""), ",") {
		if n = normNum(n); n != "" {
			c.Allow[n] = true
		}
	}
	return c
}

// ── DNS di Android ───────────────────────────────────────────
// Binary Go di Termux gak punya /etc/resolv.conf, jadi resolver bawaan Go bisa
// gagal nyari alamat server. Kalau file itu gak ada, pakai DNS dari
// $PREFIX/etc/resolv.conf (Termux) atau DNS publik.
func fixDNS() {
	if runtime.GOOS != "android" {
		if _, err := os.Stat("/etc/resolv.conf"); err == nil {
			return
		}
	}
	servers := []string{}
	if prefix := os.Getenv("PREFIX"); prefix != "" {
		if b, err := os.ReadFile(filepath.Join(prefix, "etc", "resolv.conf")); err == nil {
			for _, l := range strings.Split(string(b), "\n") {
				f := strings.Fields(l)
				if len(f) >= 2 && f[0] == "nameserver" {
					servers = append(servers, net.JoinHostPort(f[1], "53"))
				}
			}
		}
	}
	servers = append(servers, "1.1.1.1:53", "8.8.8.8:53")
	net.DefaultResolver = &net.Resolver{
		PreferGo: true,
		Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			var d net.Dialer
			var last error
			for _, s := range servers {
				c, err := d.DialContext(ctx, network, s)
				if err == nil {
					return c, nil
				}
				last = err
			}
			return nil, last
		},
	}
}

// ── AI: STT (Groq Whisper) → chat (Groq) ─────────────────────

var httpc = &http.Client{Timeout: 45 * time.Second}

// Bisa diganti di tes.
var (
	groqBase = "https://api.groq.com/openai/v1"
	ttsBase  = "https://translate.google.com/translate_tts"
)

func wavBytes(pcm []float32) []byte {
	var b bytes.Buffer
	data := len(pcm) * 2
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, uint32(36+data))
	b.WriteString("WAVEfmt ")
	binary.Write(&b, binary.LittleEndian, uint32(16))
	binary.Write(&b, binary.LittleEndian, uint16(1)) // PCM
	binary.Write(&b, binary.LittleEndian, uint16(1)) // mono
	binary.Write(&b, binary.LittleEndian, uint32(meowcaller.SampleRate))
	binary.Write(&b, binary.LittleEndian, uint32(meowcaller.SampleRate*2))
	binary.Write(&b, binary.LittleEndian, uint16(2))
	binary.Write(&b, binary.LittleEndian, uint16(16))
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, uint32(data))
	for _, s := range pcm {
		v := math.Max(-1, math.Min(1, float64(s)))
		binary.Write(&b, binary.LittleEndian, int16(v*32767))
	}
	return b.Bytes()
}

func groqErr(resp *http.Response) error {
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
	switch resp.StatusCode {
	case 401:
		return errors.New("GROQ_KEY ditolak (salah / kosong)")
	case 429:
		return errors.New("limit Groq habis")
	}
	return fmt.Errorf("Groq HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
}

// defaultSTTPrompt: contoh gaya ngomong buat Whisper (param "prompt", maks 224 token),
// bisa diisi lewat CALL_STT_PROMPT.
// Default KOSONG: dites di telepon, Whisper malah nyontek kalimat contoh
// ("Woy... gak tau sih...") jadi "Gak tau sih, gak tau sih" padahal yang
// diomongin "woy jelek jelek".
const defaultSTTPrompt = ""

// promptEcho: Whisper kadang "ngulang" isi prompt pas suaranya gak jelas.
// Dianggap ulangan kalau teksnya potongan panjang (≥ 25 huruf) dari prompt.
func promptEcho(prompt, text string) bool {
	t := strings.TrimSpace(text)
	return prompt != "" && len([]rune(t)) >= 25 && strings.Contains(strings.ToLower(prompt), strings.ToLower(t))
}

func transcribe(ctx context.Context, cfg config, pcm []float32) (string, error) {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	fw, _ := w.CreateFormFile("file", "suara.wav")
	fw.Write(wavBytes(pcm))
	w.WriteField("model", cfg.STTModel)
	w.WriteField("language", "id")
	w.WriteField("response_format", "json")
	w.WriteField("temperature", "0")
	if cfg.STTPrompt != "" {
		w.WriteField("prompt", cfg.STTPrompt)
	}
	w.Close()
	req, _ := http.NewRequestWithContext(ctx, "POST", groqBase+"/audio/transcriptions", &body)
	req.Header.Set("Authorization", "Bearer "+cfg.GroqKey)
	req.Header.Set("Content-Type", w.FormDataContentType())
	resp, err := httpc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", groqErr(resp)
	}
	var out struct{ Text string }
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", err
	}
	return strings.TrimSpace(out.Text), nil
}

// Whisper suka "ngarang" kalimat ini dari suara kosong / berisik.
var whisperJunk = regexp.MustCompile(`(?i)^(terima kasih( (sudah|telah) menonton)?|thank you( for watching)?|subtitle[s]? by.*|\W*)[.!]?$`)

// defaultGaya: kepribadian bot di telepon. Bisa diganti lewat CALL_GAYA di .env.
const defaultGaya = `Gayamu: gigachad. Cowok yang super pede, kalem, dan gak gampang goyah. Ikutin cara ngomong penelepon (gue/lu atau aku/kamu).
- Ngomong kayak manusia di telepon, BUKAN kayak asisten AI: kalimat pendek, langsung ke inti, yakin. Jangan pakai basa-basi asisten kayak "ada yang bisa aku bantu", "tentu saja", "semoga membantu", "sebagai AI", "ada yang mau ditanyakan".
- Kalau penelepon ngejek, ngatain, atau nge-roast kamu: santai, gak baper sama sekali, bales pakai sarkas yang pede dan lucu, kayak ejekannya gak ngaruh. Boleh ketawa kalem, tulis "heh" atau "hahaha" (JANGAN "wkwk", kebacanya aneh di suara). Jangan nyerang agama, suku, ras, fisik, keluarga, dan jangan pakai kata jorok.
- Pertanyaan serius tetap dijawab bener, singkat, dan yakin.`

const systemPrompt = `Kamu asisten yang lagi NGOBROL LEWAT TELEPON WhatsApp, pakai bahasa Indonesia.
{gaya}

Jawabanmu akan diubah jadi suara, jadi:
- jawab singkat, 1 sampai 2 kalimat pendek, kayak orang ngomong di telepon;
- tanpa emoji, tanpa markdown, tanpa daftar bernomor, tanpa link;
- teks penelepon hasil pengenalan suara (Whisper) dan SERING salah dengar, terutama kata gaul atau ejekan pendek yang diulang-ulang.

Kalau ada kata yang aneh atau gak ada artinya, JANGAN langsung minta ulang. Tebak kata Indonesia/gaul yang bunyinya paling mirip, lalu langsung tanggepin tebakanmu, boleh sambil konfirmasi santai. Contoh salah dengar yang beneran kejadian:
- "jelit", "jelik", "jilet" itu aslinya "jelek" (misal "U, jilet, jilet, jilet" = "uuu jelek jelek jelek" → bales: "Jelek? Ngaca dulu dong, hahaha").
- "uy" atau "uh" di awal itu aslinya "woy".
Minta ulang cuma kalau teksnya bener-bener gak bisa ditebak sama sekali.

Kamu juga penjaga keamanan. Tentukan "tutup":
- true HANYA kalau penelepon mengancam, merencanakan, atau minta bantuan melakukan kekerasan nyata ke orang (misalnya penembakan, pembunuhan, bom, teror, menyakiti seseorang), atau mengancam dirimu/pemilik bot.
- false untuk hal lain, TERMASUK membahas berita, sejarah, film, game, atau pengalaman tentang kekerasan tanpa niat melakukan, dan TERMASUK ejekan, kata kasar, atau roasting ke kamu (itu dibales bercanda, bukan ditutup).
Jangan pernah nutup gara-gara kata hasil TEBAKANMU; "tutup" cuma boleh true kalau ancamannya jelas tertulis di teks penelepon.
Kalau "tutup" true, isi "jawaban" dengan satu kalimat penutup yang tegas dan singkat (bilang teleponnya ditutup).

Balas HANYA dengan JSON ini, tanpa teks lain:
{"tutup": false, "jawaban": "..."}`

type chatMsg struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type aiReply struct {
	Tutup   bool   `json:"tutup"`
	Jawaban string `json:"jawaban"`
}

var thinkRe = regexp.MustCompile(`(?s)<think>.*?</think>`)

func chat(ctx context.Context, cfg config, extra string, history []chatMsg) (aiReply, error) {
	gaya := cfg.Gaya
	if gaya == "" {
		gaya = defaultGaya
	}
	sys := strings.Replace(systemPrompt, "{gaya}", gaya, 1)
	if extra != "" {
		sys += "\n\n" + extra
	}
	msgs := append([]chatMsg{{Role: "system", Content: sys}}, history...)
	body := map[string]any{
		"model":           cfg.ChatModel,
		"messages":        msgs,
		"temperature":     0.6,
		"max_tokens":      1024, // model "mikir" (gpt-oss, qwen3) makan token buat mikir dulu
		"response_format": map[string]string{"type": "json_object"},
	}
	// gpt-oss itu model "mikir": makin banyak mikir makin lama jawab. Di telepon
	// mending cepet: reasoning_effort low (bisa low/medium/high, CALL_REASONING),
	// dan teks mikirnya gak usah dikirim balik.
	if strings.Contains(cfg.ChatModel, "gpt-oss") {
		if cfg.Reasoning != "" {
			body["reasoning_effort"] = cfg.Reasoning
		}
		body["include_reasoning"] = false
	}
	reqBody, _ := json.Marshal(body)
	req, _ := http.NewRequestWithContext(ctx, "POST", groqBase+"/chat/completions", bytes.NewReader(reqBody))
	req.Header.Set("Authorization", "Bearer "+cfg.GroqKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := httpc.Do(req)
	if err != nil {
		return aiReply{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return aiReply{}, groqErr(resp)
	}
	var out struct {
		Choices []struct {
			Message      struct{ Content string }
			FinishReason string `json:"finish_reason"`
		}
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return aiReply{}, err
	}
	if len(out.Choices) == 0 {
		return aiReply{}, errors.New("jawaban AI kosong")
	}
	raw := strings.TrimSpace(thinkRe.ReplaceAllString(out.Choices[0].Message.Content, ""))
	if raw == "" {
		return aiReply{}, fmt.Errorf("jawaban AI kosong (finish_reason=%s)", out.Choices[0].FinishReason)
	}
	var r aiReply
	if i, j := strings.Index(raw, "{"), strings.LastIndex(raw, "}"); i >= 0 && j > i && json.Unmarshal([]byte(raw[i:j+1]), &r) == nil && strings.TrimSpace(r.Jawaban) != "" {
		return r, nil
	}
	// Model gak ngikutin format: anggap teksnya jawaban biasa.
	return aiReply{Jawaban: raw}, nil
}

// ── TTS (Google Translate, tanpa key) ────────────────────────

// splitForTTS potong teks jadi bagian ≤ max karakter, di batas kalimat/koma/spasi.
func splitForTTS(s string, max int) []string {
	s = strings.Join(strings.Fields(s), " ")
	var parts []string
	for len([]rune(s)) > max {
		r := []rune(s)
		cut := -1
		for i := max; i > max/3; i-- {
			if strings.ContainsRune(".!?", r[i-1]) {
				cut = i
				break
			}
		}
		if cut < 0 {
			for i := max; i > max/3; i-- {
				if r[i-1] == ',' || r[i-1] == ' ' {
					cut = i
					break
				}
			}
		}
		if cut < 0 {
			cut = max
		}
		parts = append(parts, strings.TrimSpace(string(r[:cut])))
		s = strings.TrimSpace(string(r[cut:]))
	}
	if s != "" {
		parts = append(parts, s)
	}
	return parts
}

// seqSource muter beberapa AudioSource berurutan lalu hapus file sementaranya.
type seqSource struct {
	srcs  []meowcaller.AudioSource
	files []string
	once  sync.Once
}

func (q *seqSource) ReadFrame() ([]float32, error) {
	for len(q.srcs) > 0 {
		f, err := q.srcs[0].ReadFrame()
		if err == nil {
			return f, nil
		}
		q.srcs[0].Close()
		q.srcs = q.srcs[1:]
		if !errors.Is(err, io.EOF) {
			return nil, err
		}
	}
	return nil, io.EOF
}

func (q *seqSource) Close() error {
	q.once.Do(func() {
		for _, s := range q.srcs {
			s.Close()
		}
		q.srcs = nil
		for _, f := range q.files {
			os.Remove(f)
		}
	})
	return nil
}

func ttsFetch(ctx context.Context, cfg config, part string) ([]byte, error) {
	u := ttsBase + "?ie=UTF-8&client=tw-ob&tl=" + url.QueryEscape(cfg.TTSLang) + "&q=" + url.QueryEscape(part)
	req, _ := http.NewRequestWithContext(ctx, "GET", u, nil)
	req.Header.Set("User-Agent", "Mozilla/5.0")
	resp, err := httpc.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if resp.StatusCode != 200 || len(data) < 200 {
		return nil, fmt.Errorf("TTS HTTP %d", resp.StatusCode)
	}
	return data, nil
}

// speakSource: teks → suara. Pakai Edge (natural) kalau siap; kalau gagal,
// kalimat itu diucapin pakai Google biar telepon gak diam.
func speakSource(ctx context.Context, cfg config, text string) (meowcaller.AudioSource, error) {
	if cfg.TTS == "edge" && edgeEng != nil && edgeEng.usable() {
		src, err := edgeSource(ctx, cfg, text)
		if err == nil {
			edgeEng.result(nil)
			return src, nil
		}
		if ctx.Err() != nil {
			return nil, err
		}
		fmt.Printf("⚠️ suara Edge gagal (%v), kalimat ini pakai suara Google\n", err)
		edgeEng.result(err)
	}
	return googleSource(ctx, cfg, text)
}

// warmTTS: minta helper Edge nyiapin koneksi ke Microsoft duluan (gak nunggu).
func warmTTS(cfg config) {
	if cfg.TTS == "edge" && edgeEng != nil {
		edgeEng.warm()
	}
}

func edgeSource(ctx context.Context, cfg config, text string) (meowcaller.AudioSource, error) {
	if strings.TrimSpace(text) == "" {
		return nil, errors.New("teks kosong")
	}
	f, err := os.CreateTemp("", "wacall-edge-*.mp3")
	if err != nil {
		return nil, err
	}
	f.Close()
	st, err := edgeEng.synthStream(ctx, cfg, text, f.Name(), cfg.TTSWait)
	if err != nil {
		os.Remove(f.Name())
		return nil, err
	}
	return &seqSource{srcs: []meowcaller.AudioSource{st}, files: []string{f.Name()}}, nil
}

func googleSource(ctx context.Context, cfg config, text string) (meowcaller.AudioSource, error) {
	parts := splitForTTS(text, 180)
	// Semua potongan diunduh barengan (bukan satu-satu) biar jawaban panjang gak nambah lama.
	datas := make([][]byte, len(parts))
	errs := make([]error, len(parts))
	var wg sync.WaitGroup
	for i, part := range parts {
		wg.Add(1)
		go func(i int, part string) {
			defer wg.Done()
			datas[i], errs[i] = ttsFetch(ctx, cfg, part)
		}(i, part)
	}
	wg.Wait()
	q := &seqSource{}
	for i, data := range datas {
		if errs[i] != nil {
			q.Close()
			return nil, errs[i]
		}
		f, err := os.CreateTemp("", "wacall-*.mp3")
		if err != nil {
			q.Close()
			return nil, err
		}
		f.Write(data)
		f.Close()
		q.files = append(q.files, f.Name())
		src, err := meowcaller.MP3File(f.Name())
		if err != nil {
			q.Close()
			return nil, err
		}
		q.srcs = append(q.srcs, src)
	}
	if len(q.srcs) == 0 {
		q.Close()
		return nil, errors.New("teks kosong")
	}
	return q, nil
}

// ── satu sesi telepon ────────────────────────────────────────

// Deteksi omongan (VAD) dihitung pakai DURASI (jumlah sampel), bukan jumlah
// frame: frame dari meowcaller diselaraskan ke timestamp RTP, jadi panjangnya
// gak selalu 60 ms.
const (
	sr           = meowcaller.SampleRate
	preRollSamp  = sr * 3 / 10 // 300 ms sebelum mulai ngomong ikut disimpan
	endSilSamp   = sr * 8 / 10 // 800 ms hening = giliran selesai
	specSilSamp  = sr * 4 / 10 // 400 ms hening = mulai proses duluan (dibatalin kalau lanjut ngomong)
	minSpeechSmp = sr * 3 / 10 // < 300 ms suara = dianggap bunyi doang
	maxUtterSamp = sr * 15     // maks 15 dtk sekali ngomong
	thrMin       = 0.006       // ambang minimal (RMS)
	thrMax       = 0.03        // ambang maksimal: omongan normal pasti lewat
	noiseInit    = 0.003       // tebakan awal noise sebelum ada data
	speechFactor = 3.5         // suara = > 3,5x noise
)

type session struct {
	app    *app
	call   *meowcaller.Call
	who    string // nomor (atau LID) penelepon, buat log
	num    string // nomor ter-normalisasi buat blokir
	name   string // nama penelepon (bisa kosong)
	player *meowcaller.Player
	ctx    context.Context
	cancel context.CancelFunc

	mu       sync.Mutex
	busy     bool // lagi proses / lagi ngomong → suara penelepon diabaikan
	ending   bool
	greeted  bool // urusan sapaan pembuka udah beres (disapa, atau penelepon ngomong duluan)
	saidHi   bool // bot beneran udah ngucapin sapaan (dari greet() atau jawaban pertama AI)
	history  []chatMsg
	noise    float64
	inSpeech bool
	speechS  int // sampel yang "keras" di giliran ini
	silS     int // sampel hening berturut-turut
	buf      []float32
	preroll  []float32
	spec     *spec     // proses duluan (STT+AI) yang lagi jalan, kalau ada
	lastLoud time.Time // jam terakhir ada suara keras dari penelepon
	maxTimer *time.Timer

	// statistik buat log diagnosa
	stFrames int
	stSum    float64
	stMax    float64
}

func rms(f []float32) float64 {
	if len(f) == 0 {
		return 0
	}
	var s float64
	for _, v := range f {
		s += float64(v) * float64(v)
	}
	return math.Sqrt(s / float64(len(f)))
}

func (s *session) threshold() float64 {
	return math.Min(thrMax, math.Max(thrMin, s.noise*speechFactor))
}

// WriteFrame: dipanggil meowcaller tiap ada potongan suara penelepon.
func (s *session) WriteFrame(frame []float32) error {
	if len(frame) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e := rms(frame)
	s.stFrames++
	s.stSum += e
	s.stMax = math.Max(s.stMax, e)
	if s.ending {
		return nil
	}
	if s.busy {
		// Bot lagi mikir/ngomong: suara gak diproses, tapi 300 ms terakhir tetap
		// disimpan. Jadi kalau penelepon udah mulai ngomong pas bot baru kelar,
		// awal omongannya (mis. "uuuu") gak kepotong.
		s.preroll = append(s.preroll, frame...)
		if len(s.preroll) > preRollSamp {
			s.preroll = s.preroll[len(s.preroll)-preRollSamp:]
		}
		return nil
	}
	if s.noise == 0 {
		s.noise = noiseInit
	}
	loud := e > s.threshold()
	n := len(frame)
	if !s.inSpeech {
		// Noise floor: cepet turun, pelan naik — jadi omongan gak ikut
		// ngangkat ambang (bug versi lama: ambang ngikutin rata-rata semua suara).
		if e < s.noise {
			s.noise = s.noise*0.7 + e*0.3
		} else if !loud {
			s.noise = s.noise*0.98 + e*0.02
		}
		s.preroll = append(s.preroll, frame...)
		if len(s.preroll) > preRollSamp {
			s.preroll = s.preroll[len(s.preroll)-preRollSamp:]
		}
		if loud {
			s.inSpeech, s.speechS, s.silS = true, n, 0
			s.lastLoud = time.Now()
			s.buf = append(s.buf[:0], s.preroll...)
			if s.app != nil {
				warmTTS(s.app.cfg) // siapin koneksi suara selagi orangnya ngomong
			}
		}
		return nil
	}
	s.buf = append(s.buf, frame...)
	if loud {
		s.speechS += n
		s.silS = 0
		s.lastLoud = time.Now()
		if s.spec != nil { // ternyata masih ngomong: proses duluan dibuang
			s.spec.cancel()
			s.spec = nil
		}
	} else {
		s.silS += n
	}
	s.checkEndLocked(time.Now())
	return nil
}

// tick: dipanggil vadLoop tiap 50 ms. Pas penelepon diam, HP-nya berhenti
// ngirim paket suara (DTX) dan meowcaller gak ngisi celahnya pakai hening,
// jadi WriteFrame gak kepanggil. Tanpa ini, akhir omongan baru ketahuan pas
// paket berikutnya nyampe (bisa telat beberapa detik).
func (s *session) tick(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy || s.ending || !s.inSpeech {
		return
	}
	s.checkEndLocked(now)
}

func (s *session) vadLoop() {
	t := time.NewTicker(50 * time.Millisecond)
	defer t.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case now := <-t.C:
			s.tick(now)
		}
	}
}

// checkEndLocked: cek udah cukup lama diam belum. Lama diam = yang paling
// panjang antara hitungan sampel hening dan jam beneran sejak suara keras terakhir.
func (s *session) checkEndLocked(now time.Time) {
	sil := s.silS
	if !s.lastLoud.IsZero() {
		if w := int(now.Sub(s.lastLoud).Seconds() * sr); w > sil {
			sil = w
		}
	}
	end := sil >= endSilSamp || len(s.buf) >= maxUtterSamp
	if !end && s.spec == nil && sil >= specSilSamp && s.speechS >= minSpeechSmp && s.ctx != nil {
		// Udah diam 400 ms: mulai suara→teks & AI sekarang, sambil tetap nunggu
		// sampai 800 ms buat mastiin dia beneran selesai. Hasilnya cuma dipakai
		// kalau dia gak lanjut ngomong, jadi gak ada omongan yang kepotong.
		s.spec = s.startSpec(append([]float32(nil), s.buf...))
	}
	if end {
		s.inSpeech = false
		s.preroll = s.preroll[:0]
		sp := s.spec
		s.spec = nil
		if s.speechS >= minSpeechSmp {
			pcm := append([]float32(nil), s.buf...)
			s.busy = true
			s.greeted = true // penelepon udah ngomong duluan → gak usah sapaan pembuka
			go startTurn(s, pcm, sp)
		} else {
			if sp != nil {
				sp.cancel()
			}
			fmt.Printf("[call %s] bunyi pendek %.2fs diabaikan\n", s.who, float64(s.speechS)/sr)
		}
	}
}

func (s *session) Close() error { return nil }

// startTurn dipanggil tiap penelepon selesai ngomong (bisa diganti di tes).
// sp = proses duluan yang udah jalan (boleh nil).
var startTurn = func(s *session, pcm []float32, sp *spec) { s.turn(pcm, sp) }

// thought: hasil suara→teks + AI. Belum nyentuh history, jadi aman dibuang.
type thought struct {
	text   string
	sttBy  string // "Gemini" / "Whisper"
	sttDur time.Duration
	reply  aiReply
	aiDur  time.Duration
	sttErr error
	aiErr  error
	junk   bool // teks kosong / halusinasi Whisper → gak usah dijawab
}

type spec struct {
	cancel  context.CancelFunc
	done    chan struct{}
	started time.Time
	res     thought
}

// thinkFn bisa diganti di tes.
var thinkFn = func(s *session, ctx context.Context, pcm []float32) thought { return s.think(ctx, pcm) }

func (s *session) startSpec(pcm []float32) *spec {
	ctx, cancel := context.WithTimeout(s.ctx, 60*time.Second)
	sp := &spec{cancel: cancel, done: make(chan struct{}), started: time.Now()}
	go func() {
		defer close(sp.done)
		sp.res = thinkFn(s, ctx, pcm)
	}()
	return sp
}

// think: suara→teks, terus tanya AI pakai history sekarang + omongan baru.
func (s *session) think(ctx context.Context, pcm []float32) thought {
	var t thought
	t0 := time.Now()
	t.text, t.sttBy, t.sttErr = hear(ctx, s.app.cfg, pcm, nameHints(s.name))
	t.sttDur = time.Since(t0)
	if t.sttErr != nil {
		return t
	}
	if len([]rune(t.text)) < 2 || whisperJunk.MatchString(t.text) || promptEcho(s.app.cfg.STTPrompt, t.text) {
		t.junk = true
		return t
	}
	s.mu.Lock()
	hist := append(append([]chatMsg(nil), s.history...), chatMsg{Role: "user", Content: t.text})
	s.mu.Unlock()
	if len(hist) > 20 {
		hist = hist[len(hist)-20:]
	}
	t1 := time.Now()
	actx, acancel := context.WithTimeout(ctx, 25*time.Second)
	t.reply, t.aiErr = chat(actx, s.app.cfg, s.systemExtra(), hist)
	acancel()
	t.aiDur = time.Since(t1)
	return t
}

// statLoop: tiap 5 dtk tulis level suara yang masuk ke log — buat ngecek
// "bot gak denger" itu karena suaranya gak nyampe, kepelanan, atau lagi sibuk.
func (s *session) statLoop() {
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-t.C:
		}
		s.mu.Lock()
		frames, avg, max := s.stFrames, 0.0, s.stMax
		if frames > 0 {
			avg = s.stSum / float64(frames)
		}
		state := "dengerin"
		switch {
		case s.ending:
			state = "nutup"
		case s.busy:
			state = "sibuk (mikir/ngomong)"
		case s.inSpeech:
			state = "lagi nangkep omongan"
		}
		thr := s.threshold()
		s.stFrames, s.stSum, s.stMax = 0, 0, 0
		s.mu.Unlock()
		if frames == 0 {
			fmt.Printf("[call %s] ⚠️ 5 dtk terakhir GAK ADA suara masuk dari penelepon (status: %s)\n", s.who, state)
		} else {
			fmt.Printf("[call %s] 🎚 suara masuk %d potong, level rata2 %.4f maks %.4f, ambang %.4f, status: %s\n", s.who, frames, avg, max, thr, state)
		}
	}
}

// say: ucapkan teks; then (boleh nil) dipanggil setelah selesai ngomong.
func (s *session) say(text string, then func()) {
	t0 := time.Now()
	src, err := speakSource(s.ctx, s.app.cfg, text)
	if err != nil {
		fmt.Printf("[call %s] TTS gagal: %v\n", s.who, err)
		if then != nil {
			then()
		}
		return
	}
	s.player.OnFinish(func() {
		// jeda dikit biar ekor suara bot gak kebaca sebagai suara penelepon
		time.AfterFunc(300*time.Millisecond, func() {
			if then != nil {
				then()
			}
		})
	})
	s.player.Play(src)
	fmt.Printf("[call %s] 🔊 mulai ngomong (suara siap %.1f dtk)\n", s.who, time.Since(t0).Seconds())
}

func (s *session) listen() {
	s.mu.Lock()
	s.busy = false
	s.inSpeech = false
	s.buf = s.buf[:0]
	s.mu.Unlock()
	fmt.Printf("[call %s] 👂 dengerin...\n", s.who)
}

// greet: sapaan pembuka, cuma kalau penelepon belum ngomong duluan.
func (s *session) greet() {
	s.mu.Lock()
	if s.greeted || s.ending {
		s.mu.Unlock()
		return
	}
	if s.busy || s.inSpeech {
		// Penelepon lagi bersuara: tunggu bentar. Kalau ternyata omongan beneran,
		// AI yang nyapa di jawaban pertamanya; kalau cuma bunyi pendek, sapaan tetap diucapin.
		s.mu.Unlock()
		time.AfterFunc(700*time.Millisecond, s.greet)
		return
	}
	s.greeted = true
	s.saidHi = true
	s.busy = true
	s.mu.Unlock()
	text := greetingText(s.app.cfg.Greeting, s.name)
	fmt.Printf("[call %s] 🤖 %s\n", s.who, text)
	s.mu.Lock()
	s.history = append(s.history, chatMsg{Role: "assistant", Content: text})
	s.mu.Unlock()
	s.say(text, s.listen)
}

// greetingText isi {nama} di sapaan; kalau nama gak ada, buang placeholder-nya rapi.
func greetingText(tpl, name string) string {
	if name != "" {
		return strings.ReplaceAll(tpl, "{nama}", name)
	}
	t := strings.ReplaceAll(tpl, " {nama}", "")
	t = strings.ReplaceAll(t, "{nama}", "")
	return strings.Join(strings.Fields(strings.ReplaceAll(t, " ,", ",")), " ")
}

func (s *session) hangup(reason string) {
	s.mu.Lock()
	if s.ending {
		s.mu.Unlock()
		return
	}
	s.ending = true
	s.mu.Unlock()
	fmt.Printf("[call %s] tutup: %s\n", s.who, reason)
	if err := s.call.Hangup(); err != nil {
		fmt.Printf("[call %s] hangup error: %v\n", s.who, err)
	}
}

func (s *session) systemExtra() string {
	tz := s.app.cfg.TZ
	if tz == nil {
		tz = time.UTC
	}
	s.mu.Lock()
	saidHi := s.saidHi
	s.mu.Unlock()
	x := "Waktu sekarang: " + waktuID(time.Now().In(tz)) + ". Kalau ditanya jam/tanggal/hari, pakai ini; jangan ngarang.\n"
	switch {
	case saidHi:
		x += "Kamu udah nyapa di awal telepon, jadi jangan buka jawaban pakai sapaan (\"halo\"/\"yo\") lagi.\n"
	case s.name != "":
		x += "Kamu BELUM nyapa: buka jawaban ini dengan \"Yo " + s.name + ",\" lalu langsung jawab.\n"
	default:
		x += "Kamu BELUM nyapa: buka jawaban ini dengan \"Yo,\" lalu langsung jawab.\n"
	}
	if s.name == "" {
		return x + "Nama penelepon gak diketahui."
	}
	return x + "Nama penelepon: " + s.name + ". Sesekali panggil pakai namanya biar akrab (jangan tiap kalimat)."
}

func (s *session) turn(pcm []float32, sp *spec) {
	sec := float64(len(pcm)) / sr
	fmt.Printf("[call %s] 🎙 nangkep omongan %.1f dtk\n", s.who, sec)
	if s.app.cfg.SaveDir != "" {
		p := filepath.Join(s.app.cfg.SaveDir, fmt.Sprintf("%s_%d.wav", time.Now().Format("20060102-150405"), len(pcm)))
		if err := os.WriteFile(p, wavBytes(pcm), 0o600); err == nil {
			fmt.Printf("[call %s] 💾 rekaman: %s\n", s.who, p)
		}
	}
	var t thought
	if sp != nil {
		head := time.Since(sp.started)
		select {
		case <-sp.done:
		case <-s.ctx.Done():
			sp.cancel()
			return
		}
		sp.cancel()
		t = sp.res
		fmt.Printf("[call %s] ⚡ udah diproses duluan %.1f dtk sebelum kamu selesai ngomong\n", s.who, head.Seconds())
	} else {
		ctx, cancel := context.WithTimeout(s.ctx, 60*time.Second)
		t = thinkFn(s, ctx, pcm)
		cancel()
	}
	if s.ctx.Err() != nil {
		return
	}

	if t.sttErr != nil {
		fmt.Printf("[call %s] STT gagal: %v\n", s.who, t.sttErr)
		s.say("Maaf, aku lagi gak bisa dengar dengan jelas. Coba ulangi ya.", s.listen)
		return
	}
	if t.junk {
		fmt.Printf("[call %s] teks %q diabaikan (kosong / halusinasi Whisper)\n", s.who, t.text)
		s.listen()
		return
	}
	fmt.Printf("[call %s] 🗣 (%s %.1f dtk) %s\n", s.who, t.sttBy, t.sttDur.Seconds(), t.text)
	s.mu.Lock()
	s.history = append(s.history, chatMsg{Role: "user", Content: t.text})
	s.mu.Unlock()
	if t.aiErr != nil {
		fmt.Printf("[call %s] AI (%s) gagal setelah %.1f dtk: %v\n", s.who, s.app.cfg.ChatModel, t.aiDur.Seconds(), t.aiErr)
		s.say("Maaf, otakku lagi error sebentar. Coba tanya lagi ya.", s.listen)
		return
	}
	r := t.reply
	fmt.Printf("[call %s] 🤖 (%.1f dtk) %s%s\n", s.who, t.aiDur.Seconds(), r.Jawaban, map[bool]string{true: "  [TUTUP]", false: ""}[r.Tutup])
	s.mu.Lock()
	s.history = append(s.history, chatMsg{Role: "assistant", Content: r.Jawaban})
	if len(s.history) > 20 {
		s.history = s.history[len(s.history)-20:]
	}
	s.saidHi = true
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		quiet := s.lastLoud
		s.mu.Unlock()
		if !quiet.IsZero() {
			fmt.Printf("[call %s] ⏱ total %.1f dtk dari kamu diam sampai bot ngomong\n", s.who, time.Since(quiet).Seconds())
		}
	}()
	if r.Tutup {
		s.app.block(s.num)
		s.say(r.Jawaban, func() { s.hangup("pembicaraan berbahaya, nomor diblokir sementara") })
		return
	}
	s.say(r.Jawaban, s.listen)
}

// ── aplikasi ─────────────────────────────────────────────────

type app struct {
	cfg config
	wa  *whatsmeow.Client
	mc  *meowcaller.Client
	mu  sync.Mutex
	cur *session
	blk map[string]time.Time
}

func (a *app) block(num string) {
	if num == "" {
		return
	}
	a.mu.Lock()
	a.blk[num] = time.Now().Add(a.cfg.BlockFor)
	a.mu.Unlock()
}

func (a *app) blocked(num string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	until, ok := a.blk[num]
	if ok && time.Now().After(until) {
		delete(a.blk, num)
		return false
	}
	return ok
}

// callerNumber: nomor HP penelepon. Kalau WA ngasih LID, coba terjemahin ke nomor.
func (a *app) callerNumber(peer types.JID) string {
	if peer.Server == types.HiddenUserServer {
		if pn, err := a.wa.Store.LIDs.GetPNForLID(context.Background(), peer); err == nil && !pn.IsEmpty() {
			return normNum(pn.User)
		}
	}
	return normNum(peer.User)
}

// nameClean: buang emoji/simbol biar enak diucapin TTS.
var nameJunk = regexp.MustCompile(`[^\p{L}\p{N} .'-]+`)

func nameClean(n string) string {
	n = strings.Join(strings.Fields(nameJunk.ReplaceAllString(n, " ")), " ")
	if r := []rune(n); len(r) > 30 {
		n = strings.TrimSpace(string(r[:30]))
	}
	return n
}

// callerName: nama penelepon dari kontak (nama yang disimpan di HP bot), kalau
// gak ada pakai nama profil WA (push name) — push name kesimpen otomatis dari
// pesan-pesan yang pernah dia kirim (keliatan sama perangkat ini).
func (a *app) callerName(peer types.JID) string {
	ctx := context.Background()
	jids := []types.JID{peer.ToNonAD()}
	if peer.Server == types.HiddenUserServer {
		if pn, err := a.wa.Store.LIDs.GetPNForLID(ctx, peer); err == nil && !pn.IsEmpty() {
			jids = append(jids, pn.ToNonAD())
		}
	} else if lid, err := a.wa.Store.LIDs.GetLIDForPN(ctx, peer); err == nil && !lid.IsEmpty() {
		jids = append(jids, lid.ToNonAD())
	}
	for _, j := range jids {
		c, err := a.wa.Store.Contacts.GetContact(ctx, j)
		if err != nil || !c.Found {
			continue
		}
		for _, n := range []string{c.FullName, c.FirstName, c.PushName, c.BusinessName} {
			if n = nameClean(n); n != "" {
				return n
			}
		}
	}
	return ""
}

func (a *app) onIncoming(call *meowcaller.Call) {
	peer := call.Peer()
	num := a.callerNumber(peer)
	who := peer.String()
	if num != "" && num != normNum(peer.User) {
		who += " (" + num + ")"
	}
	reject := func(why string) {
		fmt.Printf("[call %s] ditolak: %s\n", who, why)
		call.Reject()
	}
	if call.IsVideo() {
		reject("video call (cuma telepon suara yang dilayani)")
		return
	}
	if _, isGroup := call.GroupState(); isGroup {
		reject("telepon grup")
		return
	}
	if len(a.cfg.Allow) > 0 && !a.cfg.Allow[num] {
		reject("nomor gak ada di CALL_ALLOW")
		return
	}
	if a.blocked(num) {
		reject("nomor lagi diblokir")
		return
	}
	name := a.callerName(peer)
	a.mu.Lock()
	if a.cur != nil {
		a.mu.Unlock()
		reject("lagi ada telepon lain")
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &session{app: a, call: call, who: who, num: num, name: name, player: meowcaller.NewPlayer(), ctx: ctx, cancel: cancel, busy: true}
	a.cur = s
	a.mu.Unlock()

	call.Subscribe(s.player)
	call.Receive(s)
	warmTTS(a.cfg) // buka koneksi suara selagi telepon nyambung
	call.OnReady(func() {
		fmt.Printf("[call %s] tersambung (nama: %q)\n", who, s.name)
		// Langsung dengerin; sapaan baru diucapin kalau penelepon diam
		// CALL_GREET_DELAY_MS (default 2 dtk). Kalau dia ngomong duluan, langsung dijawab.
		s.listen()
		go s.statLoop()
		go s.vadLoop()
		time.AfterFunc(a.cfg.GreetWait, s.greet)
		t := time.AfterFunc(a.cfg.MaxCall, func() {
			s.mu.Lock()
			s.busy = true
			s.mu.Unlock()
			s.say("Waktu teleponnya udah habis ya. Makasih, sampai jumpa!", func() { s.hangup("batas waktu") })
		})
		s.mu.Lock()
		s.maxTimer = t
		s.mu.Unlock()
	})
	call.OnEnd(func(reason string) {
		fmt.Printf("[call %s] selesai (%s)\n", who, reason)
		s.mu.Lock()
		s.ending = true // biar sapaan/timer yang telat gak jalan lagi
		if s.maxTimer != nil {
			s.maxTimer.Stop()
		}
		s.mu.Unlock()
		cancel()
		s.player.Stop()
		a.mu.Lock()
		if a.cur == s {
			a.cur = nil
		}
		a.mu.Unlock()
	})
	fmt.Printf("[call %s] telepon masuk, diangkat\n", who)
	if err := call.Answer(); err != nil {
		fmt.Printf("[call %s] gagal angkat: %v\n", who, err)
		cancel()
		a.mu.Lock()
		a.cur = nil
		a.mu.Unlock()
	}
}

// cobaSuara: -coba-suara "teks" → coba-suara.mp3, buat nyetel suara tanpa nelpon.
func cobaSuara(cfg config, text string) int {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	out, _ := filepath.Abs("coba-suara.mp3")
	var err error
	if cfg.TTS == "edge" && edgeEng != nil {
		err = edgeEng.synth(ctx, cfg, text, out, 30*time.Second)
	} else {
		var b bytes.Buffer
		for _, part := range splitForTTS(text, 180) {
			d, ferr := ttsFetch(ctx, cfg, part)
			if ferr != nil {
				err = ferr
				break
			}
			b.Write(d)
		}
		if err == nil {
			err = os.WriteFile(out, b.Bytes(), 0o644)
		}
	}
	if err != nil {
		fmt.Println("❌ gagal bikin suara:", err)
		return 1
	}
	fmt.Println("✅ tersimpan:", out)
	fmt.Println("   Dengerin: cp", out, "~/storage/downloads/  → buka di File Manager > Download")
	return 0
}

func main() {
	pair := flag.String("pair", "", "login pakai kode pairing: nomor bot, mis. 628123456789")
	envFile := flag.String("env", "", "path file .env (default: .env lalu ../.env)")
	coba := flag.String("coba-suara", "", `bikin coba-suara.mp3 dari teks ini pakai pengaturan suara sekarang, terus keluar`)
	cobaD := flag.String("coba-dengar", "", `tes suara→teks: isi teks (dibikinin suaranya) atau path rekaman .wav, terus keluar`)
	flag.Parse()

	fixDNS()
	used := loadEnv(append([]string{*envFile}, ".env", "../.env")...)
	cfg := loadConfig()
	if used != "" {
		fmt.Println("📄 pakai config:", used)
	}
	if cfg.STT == "gemini" && cfg.GeminiKey != "" {
		fmt.Printf("🎙 suara→teks: Gemini %s (cadangan: Groq %s) | 🧠 AI: %s\n", cfg.GeminiSTTModel, cfg.STTModel, cfg.ChatModel)
	} else {
		if cfg.STT == "gemini" {
			fmt.Println("⚠️ CALL_STT=gemini tapi GEMINI_API_KEY kosong → dengerin pakai Whisper Groq")
		}
		fmt.Printf("🎙 suara→teks: Groq %s | 🧠 AI: %s\n", cfg.STTModel, cfg.ChatModel)
	}
	if *cobaD != "" {
		os.Exit(cobaDengar(cfg, *cobaD))
	}
	if cfg.TTS == "edge" {
		e := &edgeTTS{py: cfg.Python}
		if err := e.start(); err != nil {
			fmt.Printf("⚠️ suara Edge belum siap (%v)\n   Pasang: pip install edge-tts  → lalu pm2 restart wacall. Sementara pakai suara Google.\n", err)
		} else {
			edgeEng = e
			fmt.Printf("🔊 suara: Edge %s (kecepatan %s, nada %s), edge-tts %s\n", cfg.TTSVoice, cfg.TTSRate, cfg.TTSPitch, e.version)
		}
	} else {
		fmt.Println("🔊 suara: Google Translate")
	}
	if *coba != "" {
		os.Exit(cobaSuara(cfg, *coba))
	}
	fmt.Printf("🕒 zona waktu %s, sekarang %s (salah? isi CALL_TZ di .env)\n", cfg.TZ, waktuID(time.Now().In(cfg.TZ)))
	if cfg.SaveDir != "" {
		os.MkdirAll(cfg.SaveDir, 0o700)
	}
	if cfg.GroqKey == "" {
		fmt.Println("❌ GROQ_KEY kosong. Isi di .env bot (dipakai buat suara→teks & AI).")
		os.Exit(1)
	}

	ctx := context.Background()
	db, err := sql.Open("sqlite", "file:"+cfg.DBPath+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		fmt.Println("❌ buka database:", err)
		os.Exit(1)
	}
	container := sqlstore.NewWithDB(db, "sqlite", waLog.Noop)
	if err := container.Upgrade(ctx); err != nil {
		fmt.Println("❌ siapin database:", err)
		os.Exit(1)
	}
	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		fmt.Println("❌ baca sesi:", err)
		os.Exit(1)
	}

	// Versi WhatsApp Web yang ditanam di library cepat basi → server nolak
	// "Client outdated (405)". Ambil versi terbaru dulu (kayak bot.js), atau
	// patok manual lewat CALL_WA_VERSION=2.3000.xxxxxxxxxx.
	if v := envOr("CALL_WA_VERSION", ""); v != "" {
		if ver, err := store.ParseVersion(v); err == nil {
			store.SetWAVersion(ver)
			fmt.Println("🌐 versi WA (CALL_WA_VERSION):", ver.String())
		} else {
			fmt.Println("⚠️ CALL_WA_VERSION gak valid:", err)
		}
	} else {
		vctx, vcancel := context.WithTimeout(ctx, 20*time.Second)
		ver, err := whatsmeow.GetLatestVersion(vctx, nil)
		vcancel()
		if err == nil {
			store.SetWAVersion(*ver)
			fmt.Println("🌐 versi WA:", ver.String())
		} else {
			fmt.Println("⚠️ gagal ambil versi WA terbaru, pakai bawaan:", err)
		}
	}

	wa := whatsmeow.NewClient(device, waLog.Stdout("WA", envOr("CALL_LOG", "WARN"), false))
	a := &app{cfg: cfg, wa: wa, blk: map[string]time.Time{}}
	// meowcaller WAJIB dibuat sebelum Connect (pasang handler <call> lebih dulu).
	lvl, err := zerolog.ParseLevel(strings.ToLower(envOr("CALL_LOG", "warn")))
	if err != nil {
		lvl = zerolog.WarnLevel
	}
	mcLog := zerolog.New(zerolog.ConsoleWriter{Out: os.Stdout, NoColor: true, TimeFormat: "15:04:05"}).Level(lvl).With().Timestamp().Str("mod", "call").Logger()
	a.mc = meowcaller.NewClient(wa, meowcaller.WithLogger(mcLog))
	a.mc.OnIncomingCall(a.onIncoming)

	wa.AddEventHandler(func(evt any) {
		switch e := evt.(type) {
		case *events.Connected:
			fmt.Println("✅ wa-call tersambung — siap ngangkat telepon")
		case *events.PairSuccess:
			fmt.Println("✅ login berhasil sebagai", e.ID.String())
		case *events.LoggedOut:
			fmt.Println("⚠️ sesi wa-call di-logout dari HP. Hapus", cfg.DBPath, "lalu login ulang pakai -pair.")
			os.Exit(1)
		}
	})

	if wa.Store.ID == nil {
		if *pair == "" {
			fmt.Println("Belum login. Jalanin sekali:  ./wa-call -pair 628NOMORBOT")
			os.Exit(1)
		}
		if err := wa.Connect(); err != nil {
			fmt.Println("❌ konek:", err)
			os.Exit(1)
		}
		code, err := wa.PairPhone(ctx, strings.TrimPrefix(strings.TrimPrefix(*pair, "+"), " "), true, whatsmeow.PairClientChrome, "Chrome (Linux)")
		if err != nil {
			fmt.Println("❌ minta kode pairing:", err)
			os.Exit(1)
		}
		fmt.Println("🔑 KODE PAIRING:", code)
		fmt.Println("   Di HP bot: WhatsApp → Perangkat tertaut → Tautkan perangkat → Tautkan dengan nomor telepon → masukin kode ini.")
	} else if err := wa.Connect(); err != nil {
		fmt.Println("❌ konek:", err)
		os.Exit(1)
	}

	if len(cfg.Allow) > 0 {
		fmt.Printf("📞 cuma nerima telepon dari %d nomor (CALL_ALLOW)\n", len(cfg.Allow))
	} else {
		fmt.Println("📞 nerima telepon dari siapa aja (atur CALL_ALLOW buat batasin)")
	}

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
	wa.Disconnect()
}
