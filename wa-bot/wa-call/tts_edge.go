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
	edgeMaxFails = 2               // gagal/kelamaan berturut-turut segini...
	edgeOffFor   = 5 * time.Minute // ...Edge diistirahatin segini, pakai Google dulu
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
	OK      bool   `json:"ok"`
	Error   string `json:"error"`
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
			delete(e.pending, r.ID)
			e.mu.Unlock()
			if ch != nil {
				ch <- r // buffer 1; kalau yang minta udah nyerah, gak ada yang nunggu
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

// synth: ubah teks jadi MP3 di path out, maksimal nunggu timeout. Kalau
// kelamaan, permintaannya ditinggal (helper tetap hidup buat kalimat berikutnya).
func (e *edgeTTS) synth(ctx context.Context, cfg config, text, out string, timeout time.Duration) error {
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
		return errors.New("helper edge-tts lagi dinyalain ulang")
	}
	e.nextID++
	id := e.nextID
	ch := make(chan edgeReply, 1)
	if e.pending == nil {
		e.pending = map[int64]chan edgeReply{}
	}
	e.pending[id] = ch
	req, _ := json.Marshal(map[string]any{
		"id": id, "text": text, "voice": cfg.TTSVoice, "rate": cfg.TTSRate, "pitch": cfg.TTSPitch, "out": out,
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
		return werr
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case r := <-ch:
		if !r.OK {
			return errors.New(r.Error)
		}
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
