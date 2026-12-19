package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/purpshell/meowcaller"
)

// Suara→teks pakai Whisper di Groq. Biar lebih jarang salah dengar, suara yang
// sama dikirim ke beberapa model sekaligus (default whisper-large-v3 +
// whisper-large-v3-turbo) terus diambil hasil yang paling yakin. Tingkat
// yakinnya dari angka Groq sendiri (response_format=verbose_json):
//   avg_logprob     makin deket 0 makin yakin; ≤ -0,5 = kemungkinan salah (dokumentasi Groq)
//   no_speech_prob  deket 1 = kemungkinan cuma hening/bunyi
//   compression_ratio kegedean = teks muter-muter (halusinasi)
// Hasil yang kurang yakin tetap dipakai, tapi AI dikasih tahu biar nebak/minta ulang.

const (
	sttExtraWait   = 600 * time.Millisecond // abis hasil pertama, nunggu model lain maksimal segini
	unclearLogprob = -0.5                   // batas "kurang yakin" (dari dokumentasi Groq)
	// aturan bawaan Whisper buat buang hasil dari suara kosong
	silentNoSpeech = 0.6
	silentLogprob  = -1.0
	unclearTag     = "[suara kurang jelas] "
)

// sttRes: hasil dengar satu model.
type sttRes struct {
	model    string
	text     string
	conf     bool    // ada angka yakin (segments) dari Groq
	logprob  float64 // rata-rata avg_logprob per segmen, ditimbang durasi
	noSpeech float64
	compr    float64
	dur      time.Duration
	err      error
}

// heard: hasil akhir yang dipilih.
type heard struct {
	sttRes
	unclear bool     // kemungkinan salah dengar → dikasih tanda ke AI
	silent  bool     // kemungkinan cuma hening/bunyi → gak usah dijawab
	others  []sttRes // hasil model lain (buat log)
}

// splitModels: "a, b" → [a b]
func splitModels(s string) []string {
	var out []string
	for _, m := range strings.Split(s, ",") {
		if m = strings.TrimSpace(m); m != "" {
			out = append(out, m)
		}
	}
	return out
}

// shortModel: whisper-large-v3-turbo → turbo, whisper-large-v3 → large-v3
func shortModel(m string) string {
	switch m {
	case "whisper-large-v3-turbo":
		return "turbo"
	case "whisper-large-v3":
		return "large-v3"
	}
	return m
}

// whisperOnce: r dinamain di signature biar defer bisa ngisi lama prosesnya
// ke nilai yang dibalikin (bug sebelumnya: log selalu "0.0 dtk").
func whisperOnce(ctx context.Context, cfg config, model string, pcm []float32) (r sttRes) {
	r.model = model
	t0 := time.Now()
	defer func() { r.dur = time.Since(t0) }()
	var body bytes.Buffer
	w := multipart.NewWriter(&body)
	fw, _ := w.CreateFormFile("file", "suara.wav")
	fw.Write(wavBytes(pcm))
	w.WriteField("model", model)
	w.WriteField("language", "id")
	w.WriteField("response_format", "verbose_json")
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
		r.err = err
		return r
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		r.err = groqErr(resp)
		return r
	}
	var out struct {
		Text     string `json:"text"`
		Segments []struct {
			Start            float64 `json:"start"`
			End              float64 `json:"end"`
			AvgLogprob       float64 `json:"avg_logprob"`
			NoSpeechProb     float64 `json:"no_speech_prob"`
			CompressionRatio float64 `json:"compression_ratio"`
		} `json:"segments"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		r.err = err
		return r
	}
	r.text = strings.TrimSpace(out.Text)
	var wsum float64
	for _, sg := range out.Segments {
		wt := sg.End - sg.Start
		if wt <= 0 {
			wt = 0.01
		}
		wsum += wt
		r.logprob += sg.AvgLogprob * wt
		r.noSpeech += sg.NoSpeechProb * wt
		r.compr = max(r.compr, sg.CompressionRatio)
	}
	if wsum > 0 {
		r.conf = true
		r.logprob /= wsum
		r.noSpeech /= wsum
	}
	return r
}

// foreignRatio: bagian huruf yang bukan huruf latin biasa (ð, å, ا, 你 ...).
// Bahasa Indonesia gak pakai huruf begitu, jadi itu tanda salah dengar.
func foreignRatio(s string) float64 {
	var letters, foreign int
	for _, c := range s {
		if unicode.IsLetter(c) {
			letters++
			if c > unicode.MaxASCII {
				foreign++
			}
		}
	}
	if letters == 0 {
		return 0
	}
	return float64(foreign) / float64(letters)
}

// score: makin gede makin bisa dipercaya.
func (r sttRes) score() float64 {
	if r.err != nil {
		return -100
	}
	if r.text == "" {
		return -10
	}
	s := -0.3 // gak ada angka yakin: anggap sedang
	if r.conf {
		s = r.logprob
	}
	if r.compr > 2.4 {
		s -= 0.5
	}
	return s - 3*foreignRatio(r.text)
}

// hear: dengerin pakai semua model di CALL_STT_MODEL barengan, ambil yang paling yakin.
func hear(ctx context.Context, cfg config, pcm []float32) (heard, error) {
	models := cfg.STTModels
	if len(models) == 0 {
		models = []string{"whisper-large-v3-turbo"}
	}
	cctx, cancel := context.WithCancel(ctx)
	defer cancel() // model yang telat dibatalin
	ch := make(chan sttRes, len(models))
	for _, m := range models {
		go func(m string) { ch <- whisperOnce(cctx, cfg, m, pcm) }(m)
	}
	var got []sttRes
	var extra <-chan time.Time
collect:
	for len(got) < len(models) {
		select {
		case r := <-ch:
			got = append(got, r)
			if r.err == nil && extra == nil {
				extra = time.After(sttExtraWait)
			}
		case <-extra:
			break collect
		case <-ctx.Done():
			return heard{}, ctx.Err()
		}
	}
	best := -1
	for i, r := range got {
		if best < 0 || r.score() > got[best].score() {
			best = i
		}
	}
	if got[best].err != nil {
		return heard{sttRes: got[best]}, got[best].err
	}
	h := heard{sttRes: got[best]}
	for i, r := range got {
		if i != best {
			h.others = append(h.others, r)
		}
	}
	if h.conf {
		h.silent = h.noSpeech > silentNoSpeech && h.logprob < silentLogprob
		h.unclear = h.logprob <= unclearLogprob
	}
	if foreignRatio(h.text) > 0 {
		h.unclear = true
	}
	return h, nil
}

// transcribe: suara→teks (teksnya aja).
func transcribe(ctx context.Context, cfg config, pcm []float32) (string, error) {
	h, err := hear(ctx, cfg, pcm)
	return h.text, err
}

// describe: buat log, mis. "large-v3 0.5 dtk, yakin -0.21".
func (r sttRes) describe() string {
	if r.err != nil {
		return fmt.Sprintf("%s gagal: %v", shortModel(r.model), r.err)
	}
	if !r.conf {
		return fmt.Sprintf("%s %.1f dtk", shortModel(r.model), r.dur.Seconds())
	}
	return fmt.Sprintf("%s %.1f dtk, yakin %.2f", shortModel(r.model), r.dur.Seconds(), r.logprob)
}

// readWav16k: baca WAV 16-bit mono 16 kHz (format rekaman CALL_REKAM_DIR).
func readWav16k(b []byte) ([]float32, error) {
	if len(b) < 12 || string(b[:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return nil, errors.New("bukan file WAV")
	}
	var fmtOK bool
	for p := 12; p+8 <= len(b); {
		id, n := string(b[p:p+4]), int(binary.LittleEndian.Uint32(b[p+4:p+8]))
		p += 8
		if n < 0 || p+n > len(b) {
			n = len(b) - p
		}
		switch id {
		case "fmt ":
			if n < 16 {
				return nil, errors.New("WAV rusak")
			}
			af, ch := binary.LittleEndian.Uint16(b[p:]), binary.LittleEndian.Uint16(b[p+2:])
			sr, bits := binary.LittleEndian.Uint32(b[p+4:]), binary.LittleEndian.Uint16(b[p+14:])
			if af != 1 || ch != 1 || sr != meowcaller.SampleRate || bits != 16 {
				return nil, fmt.Errorf("WAV harus PCM 16-bit mono %d Hz (ini: format %d, %d channel, %d Hz, %d-bit)", meowcaller.SampleRate, af, ch, sr, bits)
			}
			fmtOK = true
		case "data":
			if !fmtOK {
				return nil, errors.New("WAV rusak (data sebelum fmt)")
			}
			pcm := make([]float32, n/2)
			for i := range pcm {
				pcm[i] = float32(int16(binary.LittleEndian.Uint16(b[p+2*i:]))) / 32768
			}
			return pcm, nil
		}
		p += n + n%2
	}
	return nil, errors.New("WAV gak ada datanya")
}

// cobaDengar: -coba-dengar "teks" (dibikinin suaranya pakai Google TTS) atau
// -coba-dengar rekaman.wav → hasil dengar tiap model + yang dipilih.
func cobaDengar(cfg config, arg string) int {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	var pcm []float32
	if strings.HasSuffix(strings.ToLower(arg), ".wav") {
		b, err := os.ReadFile(arg)
		if err == nil {
			pcm, err = readWav16k(b)
		}
		if err != nil {
			fmt.Println("❌ baca rekaman:", err)
			return 1
		}
		fmt.Printf("🎧 rekaman %s (%.1f dtk)\n", arg, float64(len(pcm))/meowcaller.SampleRate)
	} else {
		mp3, err := ttsFetch(ctx, cfg, arg)
		if err != nil {
			fmt.Println("❌ bikin suara contoh (Google TTS):", err)
			return 1
		}
		f, err := os.CreateTemp("", "wacall-dengar-*.mp3")
		if err != nil {
			fmt.Println("❌", err)
			return 1
		}
		f.Write(mp3)
		f.Close()
		defer os.Remove(f.Name())
		st := newMP3Stream(f.Name())
		st.finish(nil)
		for {
			fr, err := st.ReadFrame()
			if err != nil {
				break
			}
			if len(fr) == 0 {
				time.Sleep(5 * time.Millisecond)
			}
			pcm = append(pcm, fr...)
		}
		fmt.Printf("🎧 suara contoh dari Google TTS: %q (%.1f dtk)\n", arg, float64(len(pcm))/meowcaller.SampleRate)
	}
	if cfg.GroqKey == "" {
		fmt.Println("❌ GROQ_KEY kosong")
		return 1
	}
	h, err := hear(ctx, cfg, pcm)
	for _, r := range append([]sttRes{h.sttRes}, h.others...) {
		if r.err != nil {
			fmt.Printf("   %s\n", r.describe())
		} else {
			fmt.Printf("   %s: %s\n", r.describe(), r.text)
		}
	}
	if err != nil {
		fmt.Println("❌ gagal dengerin:", err)
		return 1
	}
	note := ""
	if h.unclear {
		note = " (kurang yakin → AI dikasih tahu biar nebak/minta ulang)"
	}
	if h.silent {
		note = " (kayaknya cuma hening/bunyi → gak dijawab)"
	}
	fmt.Printf("✅ dipakai %s: %s%s\n", shortModel(h.model), h.text, note)
	return 0
}
