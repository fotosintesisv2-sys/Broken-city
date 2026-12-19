package main

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
)

// Suara natural pakai Microsoft Edge (neural). Bagian ngobrol sama server
// Microsoft-nya diserahin ke paket Python edge-tts yang terus diupdate, lewat
// helper yang jalan terus di belakang (biar gak nunggu Python start tiap kalimat).

//go:embed edge_tts_helper.py
var edgeHelperPy []byte

// edgeEng: nil = Edge gak dipakai (CALL_TTS=google atau edge-tts belum siap).
var edgeEng *edgeTTS

const (
	edgeMaxFails = 2           // gagal/kelamaan berturut-turut segini...
	edgeOffFor   = time.Minute // ...Edge diistirahatin segini, pakai Google dulu
)

type edgeTTS struct {
	py string // perintah python, default python3

	mu         sync.Mutex
	proc       *edgeProc
	pending    map[int64]chan edgeReply
	nextID     int64
	version    string
	restarting bool
	fails      int
	offUntil   time.Time
	lastWarm   time.Time
}

type edgeProc struct {
	cmd  *exec.Cmd
	in   io.WriteCloser
	dead chan struct{}
}

type edgeReply struct {
	ID      int64  `json:"id"`
	Ready   *bool  `json:"ready"`
	Version string `json:"version"`
	First   bool   `json:"first"` // potongan suara pertama udah ada di file
	Ms      int    `json:"ms"`
	OK      bool   `json:"ok"`
	Error   string `json:"error"`
	MsFirst *int   `json:"ms_first"`
	MsTotal int    `json:"ms_total"`
	Mode    string `json:"mode"` // pakai-ulang / sambung / biasa
}

// start: jalanin helper dan tunggu sampai siap (dipanggil sekali pas program mulai).
func (e *edgeTTS) start() error {
	p, ver, err := e.spawn()
	if err != nil {
		return err
	}
	e.mu.Lock()
	e.proc, e.version = p, ver
	e.mu.Unlock()
	return nil
}

// spawn: jalanin proses helper baru. Gak megang e.mu selama nunggu siap.
func (e *edgeTTS) spawn() (*edgeProc, string, error) {
	script := filepath.Join(os.TempDir(), "wacall-edge-tts.py")
	if err := os.WriteFile(script, edgeHelperPy, 0o600); err != nil {
		return nil, "", err
	}
	cmd := exec.Command(e.py, "-u", script)
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, "", err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, "", err
	}
	if err := cmd.Start(); err != nil {
		return nil, "", fmt.Errorf("gak bisa jalanin %s: %w", e.py, err)
	}
	p := &edgeProc{cmd: cmd, in: in, dead: make(chan struct{})}
	ready := make(chan edgeReply, 1)
	go func() {
		sc := bufio.NewScanner(out)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			var r edgeReply
			if json.Unmarshal(sc.Bytes(), &r) != nil {
				continue
			}
			if r.Ready != nil {
				select {
				case ready <- r:
				default:
				}
				continue
			}
			e.mu.Lock()
			ch := e.pending[r.ID]
			if !r.First { // jawaban terakhir buat permintaan ini
				delete(e.pending, r.ID)
			}
			e.mu.Unlock()
			if ch != nil {
				select {
				case ch <- r: // buffer 2 (first + akhir)
				default:
				}
			}
		}
		close(p.dead)
		cmd.Wait()
	}()
	// Import pertama di HP bisa lama (Python compile), kasih waktu longgar.
	select {
	case r := <-ready:
		if !*r.Ready {
			cmd.Process.Kill()
			return nil, "", fmt.Errorf("edge-tts gak siap: %s", r.Error)
		}
		return p, r.Version, nil
	case <-p.dead:
		return nil, "", errors.New("helper edge-tts langsung mati (cek pm2 logs wacall --err)")
	case <-time.After(40 * time.Second):
		cmd.Process.Kill()
		return nil, "", errors.New("helper edge-tts kelamaan nyala")
	}
}

// restartLocked: nyalain ulang helper di belakang; kalimat sekarang pakai Google dulu.
func (e *edgeTTS) restartLocked() {
	if e.restarting {
		return
	}
	e.restarting = true
	go func() {
		p, ver, err := e.spawn()
		e.mu.Lock()
		e.restarting = false
		if err == nil {
			e.proc, e.version = p, ver
		}
		e.mu.Unlock()
		if err != nil {
			fmt.Printf("⚠️ helper edge-tts gagal dinyalain ulang: %v\n", err)
		} else {
			fmt.Println("🔊 helper edge-tts nyala lagi")
		}
	}()
}

// send: kirim permintaan ke helper. Balikin channel jawaban + fungsi buat
// ninggalin permintaan (jawaban telat dibuang, file-nya dihapus belakangan).
func (e *edgeTTS) send(cfg config, text, out string, stream bool) (*edgeProc, chan edgeReply, func(), error) {
	e.mu.Lock()
	p := e.proc
	if p != nil {
		select {
		case <-p.dead:
			p, e.proc = nil, nil
		default:
		}
	}
	if p == nil {
		e.restartLocked()
		e.mu.Unlock()
		return nil, nil, nil, errors.New("helper edge-tts lagi dinyalain ulang")
	}
	e.nextID++
	id := e.nextID
	ch := make(chan edgeReply, 2)
	if e.pending == nil {
		e.pending = map[int64]chan edgeReply{}
	}
	e.pending[id] = ch
	req, _ := json.Marshal(map[string]any{
		"id": id, "text": text, "voice": cfg.TTSVoice, "rate": cfg.TTSRate, "pitch": cfg.TTSPitch,
		"out": out, "stream": stream,
	})
	_, werr := p.in.Write(append(req, '\n'))
	e.mu.Unlock()
	forget := func() {
		e.mu.Lock()
		delete(e.pending, id)
		e.mu.Unlock()
		// helper mungkin masih nulis file ini belakangan: hapus nanti
		time.AfterFunc(2*time.Minute, func() { os.Remove(out) })
	}
	if werr != nil {
		forget()
		return nil, nil, nil, werr
	}
	return p, ch, forget, nil
}

// synth: ubah teks jadi MP3 utuh di path out (buat -coba-suara).
func (e *edgeTTS) synth(ctx context.Context, cfg config, text, out string, timeout time.Duration) error {
	p, ch, forget, err := e.send(cfg, text, out, false)
	if err != nil {
		return err
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	for {
		select {
		case r := <-ch:
			if r.First {
				continue
			}
			if !r.OK {
				return fmt.Errorf("%s (%.1f dtk, koneksi: %s)", r.Error, float64(r.MsTotal)/1000, modeName(r.Mode))
			}
			fmt.Printf("🔊 Edge: kelar %.1f dtk (koneksi: %s)\n", float64(r.MsTotal)/1000, modeName(r.Mode))
			return nil
		case <-p.dead:
			forget()
			return errors.New("helper edge-tts mati")
		case <-t.C:
			forget()
			return fmt.Errorf("kelamaan (lebih dari %.1f dtk)", timeout.Seconds())
		case <-ctx.Done():
			forget()
			return ctx.Err()
		}
	}
}

// synthStream: minta suara dan balikin sumber suara begitu potongan pertama
// nyampe (maksimal nunggu firstWait). Sisanya diputer sambil nyusul.
func (e *edgeTTS) synthStream(ctx context.Context, cfg config, text, out string, firstWait time.Duration) (*mp3Stream, error) {
	p, ch, forget, err := e.send(cfg, text, out, true)
	if err != nil {
		return nil, err
	}
	t := time.NewTimer(firstWait)
	defer t.Stop()
	var r edgeReply
	select {
	case r = <-ch:
	case <-p.dead:
		forget()
		return nil, errors.New("helper edge-tts mati")
	case <-t.C:
		go e.lateResult(p, ch, forget)
		return nil, fmt.Errorf("kelamaan (suara pertama lebih dari %.1f dtk)", firstWait.Seconds())
	case <-ctx.Done():
		forget()
		return nil, ctx.Err()
	}
	if !r.First {
		if !r.OK {
			return nil, errors.New(r.Error)
		}
		// udah kelar semua sebelum sempat ngabarin potongan pertama
		st := newMP3Stream(out)
		st.finish(nil)
		return st, nil
	}
	st := newMP3Stream(out)
	go func() {
		select {
		case fin := <-ch:
			if !fin.OK {
				fmt.Printf("⚠️ suara Edge kepotong: %s\n", fin.Error)
				st.finish(errors.New(fin.Error))
				return
			}
			fmt.Printf("🔊 Edge: suara pertama %.1f dtk, kelar %.1f dtk (koneksi: %s)\n", float64(r.Ms)/1000, float64(fin.MsTotal)/1000, modeName(fin.Mode))
			st.finish(nil)
		case <-p.dead:
			st.finish(errors.New("helper edge-tts mati"))
		case <-time.After(60 * time.Second):
			forget()
			st.finish(errors.New("suara Edge gak kelar-kelar"))
		}
	}()
	return st, nil
}

// lateResult: Edge kelamaan dan kalimatnya udah diganti Google, tapi hasil
// akhirnya tetap dicatat biar ketahuan Edge-nya gagal atau cuma lambat.
func (e *edgeTTS) lateResult(p *edgeProc, ch chan edgeReply, forget func()) {
	defer forget()
	t := time.NewTimer(90 * time.Second)
	defer t.Stop()
	for {
		select {
		case r := <-ch:
			if r.First {
				continue
			}
			if r.OK {
				first := "-"
				if r.MsFirst != nil {
					first = fmt.Sprintf("%.1f", float64(*r.MsFirst)/1000)
				}
				fmt.Printf("🐢 Edge telat (udah diganti Google): suara pertama %s dtk, kelar %.1f dtk (koneksi: %s)\n",
					first, float64(r.MsTotal)/1000, modeName(r.Mode))
			} else {
				fmt.Printf("🐢 Edge telat lalu gagal (%.1f dtk, koneksi: %s): %s\n", float64(r.MsTotal)/1000, modeName(r.Mode), r.Error)
			}
			return
		case <-p.dead:
			return
		case <-t.C:
			fmt.Println("🐢 Edge gak ngasih hasil sama sekali dalam 90 dtk")
			return
		}
	}
}

func modeName(m string) string {
	switch m {
	case "pakai-ulang":
		return "dipakai ulang"
	case "sambung":
		return "baru, disimpen"
	case "biasa":
		return "biasa, sekali pakai"
	case "":
		return "?"
	}
	return m
}

// warm: suruh helper buka koneksi ke Microsoft duluan. Gak nunggu apa-apa;
// dibatasin sekali per 2 dtk biar gak nyepam helper tiap ada bunyi.
func (e *edgeTTS) warm() {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.proc == nil || time.Since(e.lastWarm) < 2*time.Second || time.Now().Before(e.offUntil) {
		return
	}
	select {
	case <-e.proc.dead:
		return
	default:
	}
	e.lastWarm = time.Now()
	e.proc.in.Write([]byte("{\"cmd\":\"warm\"}\n")) // pipe kecil, gak nge-blok (helper selalu baca)
}

// usable: false kalau Edge lagi diistirahatin karena sering gagal.
func (e *edgeTTS) usable() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return time.Now().After(e.offUntil)
}

func (e *edgeTTS) result(err error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if err == nil {
		e.fails = 0
		return
	}
	e.fails++
	if e.fails >= edgeMaxFails {
		e.fails = 0
		e.offUntil = time.Now().Add(edgeOffFor)
		fmt.Printf("⚠️ suara Edge gagal %dx berturut-turut: %v menit ke depan pakai suara Google\n", edgeMaxFails, int(edgeOffFor.Minutes()))
	}
}
