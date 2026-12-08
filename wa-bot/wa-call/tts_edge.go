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

type edgeTTS struct {
	py string // perintah python, default python3

	mu      sync.Mutex
	cmd     *exec.Cmd
	in      io.WriteCloser
	lines   chan string
	dead    chan struct{}
	version string
}

type edgeReply struct {
	Ready   *bool  `json:"ready"`
	Version string `json:"version"`
	OK      bool   `json:"ok"`
	Error   string `json:"error"`
}

func (e *edgeTTS) start() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.startLocked()
}

func (e *edgeTTS) startLocked() error {
	script := filepath.Join(os.TempDir(), "wacall-edge-tts.py")
	if err := os.WriteFile(script, edgeHelperPy, 0o600); err != nil {
		return err
	}
	cmd := exec.Command(e.py, "-u", script)
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("gak bisa jalanin %s: %w", e.py, err)
	}
	lines := make(chan string, 4)
	dead := make(chan struct{})
	go func() {
		sc := bufio.NewScanner(out)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(dead)
		cmd.Wait()
	}()
	e.cmd, e.in, e.lines, e.dead = cmd, in, lines, dead
	// Import pertama di HP bisa lama (Python compile), kasih waktu longgar.
	r, err := e.readLocked(context.Background(), 40*time.Second)
	if err != nil {
		e.killLocked()
		return err
	}
	if r.Ready == nil || !*r.Ready {
		e.killLocked()
		return fmt.Errorf("edge-tts gak siap: %s", r.Error)
	}
	e.version = r.Version
	return nil
}

func (e *edgeTTS) killLocked() {
	if e.cmd != nil && e.cmd.Process != nil {
		e.cmd.Process.Kill()
	}
	e.cmd, e.in = nil, nil
}

func (e *edgeTTS) readLocked(ctx context.Context, timeout time.Duration) (edgeReply, error) {
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case l := <-e.lines:
		var r edgeReply
		if err := json.Unmarshal([]byte(l), &r); err != nil {
			return r, fmt.Errorf("balasan helper aneh: %q", l)
		}
		return r, nil
	case <-e.dead:
		return edgeReply{}, errors.New("helper edge-tts mati (cek pm2 logs wacall --err)")
	case <-t.C:
		return edgeReply{}, errors.New("helper edge-tts kelamaan")
	case <-ctx.Done():
		return edgeReply{}, ctx.Err()
	}
}

// synth: ubah teks jadi MP3 di path out. Kalau helper mati/kelamaan, dimatiin
// dan dijalanin ulang di permintaan berikutnya.
func (e *edgeTTS) synth(ctx context.Context, cfg config, text, out string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.cmd != nil {
		select {
		case <-e.dead: // helper udah mati duluan (crash/di-kill): jalanin ulang
			e.killLocked()
		default:
		}
	}
	if e.cmd == nil {
		if err := e.startLocked(); err != nil {
			return err
		}
	}
	req, _ := json.Marshal(map[string]string{
		"text": text, "voice": cfg.TTSVoice, "rate": cfg.TTSRate, "pitch": cfg.TTSPitch, "out": out,
	})
	if _, err := e.in.Write(append(req, '\n')); err != nil {
		e.killLocked()
		return err
	}
	r, err := e.readLocked(ctx, 20*time.Second)
	if err != nil {
		e.killLocked()
		return err
	}
	if !r.OK {
		return errors.New(r.Error)
	}
	return nil
}
