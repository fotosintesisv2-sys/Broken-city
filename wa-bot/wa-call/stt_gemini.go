package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/purpshell/meowcaller"
)

// Suara→teks pakai Google Gemini (model khusus transkripsi, default
// gemini-3.5-transcribe) lewat Interactions API. Kalau gagal / kelamaan,
// kalimat itu didengerin pakai Whisper Groq biar bot gak budek.
//
// Format permintaan (dari dokumentasi Gemini "Speech-to-text"):
//   POST {geminiBase}/v1beta/interactions, header x-goog-api-key
//   {"model": "...", "input": [{"type": "audio", "data": "<base64>", "mime_type": "audio/wav"}],
//    "generation_config": {"transcription_config": {"language_codes": ["id-ID"],
//                                                   "custom_vocabulary": ["woy", ...]}}}
// Jawaban: teksnya ada di steps[].content[].text.

var geminiBase = "https://generativelanguage.googleapis.com"

// defaultSTTKata: kata gaul yang sering salah didengerin, dikasih ke Gemini
// sebagai "custom_vocabulary" biar lebih kena. Ganti lewat CALL_STT_KATA.
const defaultSTTKata = "woy,jelek,anjir,anjay,njir,bro,bang,gue,lu,gak,nggak,ngapain,apaan,dong,sih,bego,goblok,tolol"

const (
	geminiMaxFails = 2           // gagal berturut-turut segini...
	geminiOffFor   = time.Minute // ...Gemini diistirahatin, pakai Whisper dulu
)

var geminiState struct {
	mu       sync.Mutex
	fails    int
	offUntil time.Time
}

func geminiUsable() bool {
	geminiState.mu.Lock()
	defer geminiState.mu.Unlock()
	return time.Now().After(geminiState.offUntil)
}

func geminiResult(err error) {
	geminiState.mu.Lock()
	defer geminiState.mu.Unlock()
	if err == nil {
		geminiState.fails = 0
		return
	}
	geminiState.fails++
	if geminiState.fails >= geminiMaxFails {
		geminiState.fails = 0
		geminiState.offUntil = time.Now().Add(geminiOffFor)
		fmt.Printf("⚠️ Gemini gagal %dx berturut-turut: %v menit ke depan dengerin pakai Whisper Groq\n", geminiMaxFails, int(geminiOffFor.Minutes()))
	}
}

// splitKata: "a, b,,c" → [a b c]
func splitKata(s string) []string {
	var out []string
	for _, k := range strings.Split(s, ",") {
		if k = strings.TrimSpace(k); k != "" {
			out = append(out, k)
		}
	}
	return out
}

func transcribeGemini(ctx context.Context, cfg config, pcm []float32, hints []string) (string, error) {
	vocab := append(append([]string(nil), cfg.STTKata...), hints...)
	tc := map[string]any{"language_codes": []string{"id-ID"}}
	if len(vocab) > 0 {
		tc["custom_vocabulary"] = vocab
	}
	reqBody, _ := json.Marshal(map[string]any{
		"model": cfg.GeminiSTTModel,
		"input": []any{map[string]any{
			"type": "audio", "data": base64.StdEncoding.EncodeToString(wavBytes(pcm)), "mime_type": "audio/wav",
		}},
		"generation_config": map[string]any{"transcription_config": tc},
	})
	req, _ := http.NewRequestWithContext(ctx, "POST", geminiBase+"/v1beta/interactions", bytes.NewReader(reqBody))
	req.Header.Set("x-goog-api-key", cfg.GeminiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := httpc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode != 200 {
		return "", geminiErr(resp.StatusCode, raw)
	}
	return parseGeminiText(raw)
}

func geminiErr(code int, raw []byte) error {
	type gErr struct {
		Error struct{ Message string } `json:"error"`
	}
	var e gErr
	if json.Unmarshal(raw, &e) != nil {
		var arr []gErr // Google kadang ngirim error dalam bentuk [{"error": ...}]
		if json.Unmarshal(raw, &arr) == nil && len(arr) > 0 {
			e = arr[0]
		}
	}
	msg := strings.TrimSpace(e.Error.Message)
	if msg == "" {
		msg = strings.TrimSpace(string(raw))
	}
	if len(msg) > 300 {
		msg = msg[:300] + "…"
	}
	switch code {
	case 400:
		if strings.Contains(strings.ToLower(msg), "api key") {
			return errors.New("GEMINI_API_KEY ditolak (salah / kosong)")
		}
	case 401, 403:
		return fmt.Errorf("GEMINI_API_KEY ditolak (HTTP %d): %s", code, msg)
	case 429:
		return errors.New("limit gratis Gemini habis (HTTP 429)")
	}
	return fmt.Errorf("Gemini HTTP %d: %s", code, msg)
}

// parseGeminiText: ambil teks dari jawaban Interactions API. Dokumentasinya
// bilang teksnya di steps[].content[].text; "outputs[].text" juga dibaca buat
// jaga-jaga kalau bentuk jawabannya beda.
func parseGeminiText(raw []byte) (string, error) {
	var out struct {
		Status string `json:"status"`
		Steps  []struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"steps"`
		Outputs []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", fmt.Errorf("jawaban Gemini gak kebaca: %v", err)
	}
	var parts []string
	found := false
	for _, st := range out.Steps {
		if st.Type != "" && st.Type != "model_output" {
			continue
		}
		for _, c := range st.Content {
			if c.Type == "" || c.Type == "text" {
				found = true
				if t := strings.TrimSpace(c.Text); t != "" {
					parts = append(parts, t)
				}
			}
		}
	}
	if !found {
		for _, o := range out.Outputs {
			if o.Type == "" || o.Type == "text" {
				found = true
				if t := strings.TrimSpace(o.Text); t != "" {
					parts = append(parts, t)
				}
			}
		}
	}
	if !found {
		if out.Status != "" && out.Status != "completed" {
			return "", fmt.Errorf("Gemini status %q tanpa teks", out.Status)
		}
		// selesai tapi gak ada teks = gak ada omongan; kalau bentuknya beda
		// sama sekali, tampilin awalnya biar bisa dibenerin.
		if len(out.Steps) == 0 && len(out.Outputs) == 0 {
			s := string(raw)
			if len(s) > 300 {
				s = s[:300] + "…"
			}
			return "", fmt.Errorf("bentuk jawaban Gemini gak dikenal: %s", s)
		}
	}
	return strings.Join(parts, " "), nil
}

// hear: suara→teks. Balikin teks + siapa yang dengerin ("Gemini"/"Whisper").
func hear(ctx context.Context, cfg config, pcm []float32, hints []string) (string, string, error) {
	if cfg.STT == "gemini" && cfg.GeminiKey != "" && geminiUsable() {
		gctx, cancel := context.WithTimeout(ctx, cfg.STTWait)
		text, err := transcribeGemini(gctx, cfg, pcm, hints)
		cancel()
		if err == nil {
			geminiResult(nil)
			return text, "Gemini", nil
		}
		if ctx.Err() != nil {
			return "", "Gemini", ctx.Err()
		}
		if errors.Is(err, context.DeadlineExceeded) {
			err = fmt.Errorf("kelamaan (lebih dari %.1f dtk)", cfg.STTWait.Seconds())
		}
		fmt.Printf("⚠️ Gemini gagal dengerin (%v), kalimat ini pakai Whisper Groq\n", err)
		geminiResult(err)
		if cfg.GroqKey == "" {
			return "", "Gemini", err
		}
	}
	text, err := transcribe(ctx, cfg, pcm)
	return text, "Whisper", err
}

// nameHints: nama penelepon ikut dikasih ke Gemini biar gak salah dengar
// pas dia nyebut namanya sendiri.
func nameHints(name string) []string {
	name = strings.TrimSpace(name)
	if name == "" || strings.Trim(name, "+0123456789 -") == "" {
		return nil
	}
	return []string{name}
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
// -coba-dengar rekaman.wav → bandingin hasil dengar Gemini vs Whisper Groq.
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
	code := 0
	if cfg.GeminiKey == "" {
		fmt.Println("⚠️ GEMINI_API_KEY kosong, Gemini gak dites. Bikin key di aistudio.google.com (menu \"Get API key\") → isi di .env")
		code = 1
	} else {
		t0 := time.Now()
		text, err := transcribeGemini(ctx, cfg, pcm, nil)
		if err != nil {
			fmt.Printf("❌ Gemini (%s, %.1f dtk): %v\n", cfg.GeminiSTTModel, time.Since(t0).Seconds(), err)
			code = 1
		} else {
			fmt.Printf("✅ Gemini  (%.1f dtk): %s\n", time.Since(t0).Seconds(), text)
		}
	}
	if cfg.GroqKey != "" {
		t0 := time.Now()
		text, err := transcribe(ctx, cfg, pcm)
		if err != nil {
			fmt.Printf("❌ Whisper (%.1f dtk): %v\n", time.Since(t0).Seconds(), err)
		} else {
			fmt.Printf("✅ Whisper (%.1f dtk): %s\n", time.Since(t0).Seconds(), text)
		}
	}
	return code
}
