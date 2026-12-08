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

	"github.com/polymorfa/hypermeow"
	"github.com/polymorfa/hypermeow/store"
	"github.com/polymorfa/hypermeow/store/sqlstore"
	"github.com/polymorfa/hypermeow/types"
	"github.com/polymorfa/hypermeow/types/events"
	waLog "github.com/polymorfa/hypermeow/util/log"
	"github.com/purpshell/meowcaller"
	_ "modernc.org/sqlite" // driver sqlite Go murni (tanpa CGO) — jalan di Termux
)

// ── konfigurasi (.env) ───────────────────────────────────────

type config struct {
	GroqKey   string
	ChatModel string
	STTModel  string
	Allow     map[string]bool // kosong = semua boleh nelpon
	BlockFor  time.Duration
	MaxCall   time.Duration
	Greeting  string
	DBPath    string
	TTSLang   string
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

func envMinutes(k string, def int) time.Duration {
	n, err := strconv.Atoi(envOr(k, strconv.Itoa(def)))
	if err != nil || n <= 0 {
		n = def
	}
	return time.Duration(n) * time.Minute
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

func loadConfig() config {
	c := config{
		GroqKey:   envOr("GROQ_KEY", ""),
		ChatModel: envOr("CALL_MODEL", envOr("GROQ_MODEL", "openai/gpt-oss-120b")),
		STTModel:  envOr("CALL_STT_MODEL", "whisper-large-v3-turbo"),
		Allow:     map[string]bool{},
		BlockFor:  envMinutes("CALL_BLOCK_MIN", 60),
		MaxCall:   envMinutes("CALL_MAX_MIN", 10),
		Greeting:  envOr("CALL_GREETING", "Halo, ini asisten bot. Ada yang bisa aku bantu?"),
		DBPath:    envOr("CALL_DB", "wa-call.db"),
		TTSLang:   envOr("CALL_TTS_LANG", "id"),
	}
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

func transcribe(ctx context.Context, cfg config, pcm []float32) (string, error) {
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	fw, _ := w.CreateFormFile("file", "suara.wav")
	fw.Write(wavBytes(pcm))
	w.WriteField("model", cfg.STTModel)
	w.WriteField("language", "id")
	w.WriteField("response_format", "json")
	w.WriteField("temperature", "0")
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

const systemPrompt = `Kamu asisten yang lagi NGOBROL LEWAT TELEPON WhatsApp, pakai bahasa Indonesia santai yang sopan.
Jawabanmu akan diubah jadi suara, jadi:
- jawab singkat, 1 sampai 3 kalimat, kayak orang ngomong di telepon;
- tanpa emoji, tanpa markdown, tanpa daftar bernomor, tanpa link;
- teks penelepon hasil pengenalan suara, bisa ada salah dengar: tebak maksudnya, atau minta ulang kalau gak jelas.

Kamu juga penjaga keamanan. Tentukan "tutup":
- true HANYA kalau penelepon mengancam, merencanakan, atau minta bantuan melakukan kekerasan nyata ke orang (misalnya penembakan, pembunuhan, bom, teror, menyakiti seseorang), atau mengancam dirimu/pemilik bot.
- false untuk hal lain, TERMASUK membahas berita, sejarah, film, game, atau pengalaman tentang kekerasan tanpa niat melakukan.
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

func chat(ctx context.Context, cfg config, history []chatMsg) (aiReply, error) {
	msgs := append([]chatMsg{{Role: "system", Content: systemPrompt}}, history...)
	reqBody, _ := json.Marshal(map[string]any{
		"model":           cfg.ChatModel,
		"messages":        msgs,
		"temperature":     0.6,
		"max_tokens":      400,
		"response_format": map[string]string{"type": "json_object"},
	})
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
			Message struct{ Content string }
		}
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return aiReply{}, err
	}
	if len(out.Choices) == 0 {
		return aiReply{}, errors.New("jawaban AI kosong")
	}
	raw := strings.TrimSpace(thinkRe.ReplaceAllString(out.Choices[0].Message.Content, ""))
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

func speakSource(ctx context.Context, cfg config, text string) (meowcaller.AudioSource, error) {
	q := &seqSource{}
	for _, part := range splitForTTS(text, 180) {
		u := ttsBase + "?ie=UTF-8&client=tw-ob&tl=" + url.QueryEscape(cfg.TTSLang) + "&q=" + url.QueryEscape(part)
		req, _ := http.NewRequestWithContext(ctx, "GET", u, nil)
		req.Header.Set("User-Agent", "Mozilla/5.0")
		resp, err := httpc.Do(req)
		if err != nil {
			q.Close()
			return nil, err
		}
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
		resp.Body.Close()
		if resp.StatusCode != 200 || len(data) < 200 {
			q.Close()
			return nil, fmt.Errorf("TTS HTTP %d", resp.StatusCode)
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

const (
	frameDur       = 60 * time.Millisecond // 1 frame meowcaller
	preRollFrames  = 5                     // ~300 ms sebelum mulai ngomong ikut disimpan
	endSilence     = 13                    // ~780 ms hening = giliran selesai
	minSpeech      = 6                     // < ~360 ms dianggap noise
	maxUtterFrames = 250                   // ~15 dtk maksimal sekali ngomong
)

type session struct {
	app    *app
	call   *meowcaller.Call
	who    string // nomor (atau LID) penelepon, buat log
	num    string // nomor ter-normalisasi buat blokir
	player *meowcaller.Player
	ctx    context.Context
	cancel context.CancelFunc

	mu       sync.Mutex
	busy     bool // lagi proses / lagi ngomong → suara penelepon diabaikan
	ending   bool
	history  []chatMsg
	noise    float64
	inSpeech bool
	speech   int
	silence  int
	buf      []float32
	preroll  [][]float32
	maxTimer *time.Timer
}

func rms(f []float32) float64 {
	var s float64
	for _, v := range f {
		s += float64(v) * float64(v)
	}
	return math.Sqrt(s / float64(len(f)+1))
}

// WriteFrame: VAD sederhana berbasis energi dengan noise floor adaptif.
func (s *session) WriteFrame(frame []float32) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy || s.ending {
		return nil
	}
	e := rms(frame)
	if s.noise == 0 {
		s.noise = e
	}
	thr := math.Max(0.012, s.noise*3)
	loud := e > thr
	if !s.inSpeech {
		if !loud {
			s.noise = s.noise*0.95 + e*0.05
		}
		s.preroll = append(s.preroll, append([]float32(nil), frame...))
		if len(s.preroll) > preRollFrames {
			s.preroll = s.preroll[1:]
		}
		if loud {
			s.inSpeech, s.speech, s.silence = true, 1, 0
			s.buf = s.buf[:0]
			for _, p := range s.preroll {
				s.buf = append(s.buf, p...)
			}
		}
		return nil
	}
	s.buf = append(s.buf, frame...)
	if loud {
		s.speech++
		s.silence = 0
	} else {
		s.silence++
	}
	total := len(s.buf) / meowcaller.FrameSamples
	if s.silence >= endSilence || total >= maxUtterFrames {
		s.inSpeech = false
		s.preroll = nil
		if s.speech >= minSpeech {
			pcm := append([]float32(nil), s.buf...)
			s.busy = true
			go startTurn(s, pcm)
		}
	}
	return nil
}

func (s *session) Close() error { return nil }

// startTurn dipanggil tiap penelepon selesai ngomong (bisa diganti di tes).
var startTurn = func(s *session, pcm []float32) { s.turn(pcm) }

// say: ucapkan teks; then (boleh nil) dipanggil setelah selesai ngomong.
func (s *session) say(text string, then func()) {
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
		time.AfterFunc(250*time.Millisecond, func() {
			if then != nil {
				then()
			}
		})
	})
	s.player.Play(src)
}

func (s *session) listen() {
	s.mu.Lock()
	s.busy = false
	s.buf = s.buf[:0]
	s.mu.Unlock()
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

func (s *session) turn(pcm []float32) {
	ctx, cancel := context.WithTimeout(s.ctx, 60*time.Second)
	defer cancel()
	text, err := transcribe(ctx, s.app.cfg, pcm)
	if err != nil {
		fmt.Printf("[call %s] STT gagal: %v\n", s.who, err)
		s.say("Maaf, aku lagi gak bisa dengar dengan jelas. Coba ulangi ya.", s.listen)
		return
	}
	if len([]rune(text)) < 2 || whisperJunk.MatchString(text) {
		s.listen()
		return
	}
	fmt.Printf("[call %s] 🗣 %s\n", s.who, text)

	s.mu.Lock()
	s.history = append(s.history, chatMsg{Role: "user", Content: text})
	if len(s.history) > 20 {
		s.history = s.history[len(s.history)-20:]
	}
	hist := append([]chatMsg(nil), s.history...)
	s.mu.Unlock()

	r, err := chat(ctx, s.app.cfg, hist)
	if err != nil {
		fmt.Printf("[call %s] AI gagal: %v\n", s.who, err)
		s.say("Maaf, otakku lagi error sebentar. Coba tanya lagi ya.", s.listen)
		return
	}
	fmt.Printf("[call %s] 🤖 %s%s\n", s.who, r.Jawaban, map[bool]string{true: "  [TUTUP]", false: ""}[r.Tutup])
	s.mu.Lock()
	s.history = append(s.history, chatMsg{Role: "assistant", Content: r.Jawaban})
	s.mu.Unlock()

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
	a.mu.Lock()
	if a.cur != nil {
		a.mu.Unlock()
		reject("lagi ada telepon lain")
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &session{app: a, call: call, who: who, num: num, player: meowcaller.NewPlayer(), ctx: ctx, cancel: cancel, busy: true}
	a.cur = s
	a.mu.Unlock()

	call.Subscribe(s.player)
	call.Receive(s)
	call.OnReady(func() {
		fmt.Printf("[call %s] tersambung\n", who)
		s.say(a.cfg.Greeting, s.listen)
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

func main() {
	pair := flag.String("pair", "", "login pakai kode pairing: nomor bot, mis. 628123456789")
	envFile := flag.String("env", "", "path file .env (default: .env lalu ../.env)")
	flag.Parse()

	fixDNS()
	used := loadEnv(append([]string{*envFile}, ".env", "../.env")...)
	cfg := loadConfig()
	if used != "" {
		fmt.Println("📄 pakai config:", used)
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
	a.mc = meowcaller.NewClient(wa)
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
