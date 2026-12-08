package main

import (
	"io"
	"os"
	"sync"
	"time"

	gomp3 "github.com/hajimehoshi/go-mp3"
	"github.com/purpshell/meowcaller"
)

// mp3Stream: sumber suara dari file MP3 yang MASIH ditulis (suara Edge yang
// lagi diunduh). Decode jalan di goroutine sendiri; ReadFrame gak pernah
// nunggu: kalau datanya belum nyampe, dia ngasih frame kosong (meowcaller
// ngirim hening sebentar) dan lanjut pas datanya ada.
type mp3Stream struct {
	path string
	done chan struct{} // ditutup pas helper bilang file-nya udah lengkap
	stop chan struct{} // ditutup pas Close

	mu       sync.Mutex
	pcm      []float32
	decoded  bool // decoder udah sampai ujung file
	closed   bool
	once     sync.Once
	stopOnce sync.Once
	finErr   error
}

func newMP3Stream(path string) *mp3Stream {
	s := &mp3Stream{path: path, done: make(chan struct{}), stop: make(chan struct{})}
	go s.decode()
	return s
}

// finish: helper udah kelar nulis (err != nil kalau kepotong).
func (s *mp3Stream) finish(err error) {
	s.once.Do(func() {
		s.mu.Lock()
		s.finErr = err
		s.mu.Unlock()
		close(s.done)
	})
}

// growReader: baca file yang lagi ditulis; pas sampai ujung, tunggu data baru
// sampai helper bilang kelar (done) atau sumbernya ditutup (stop).
// Sengaja gak punya Seek, biar go-mp3 gak nyoba ngitung panjang file.
type growReader struct {
	f    *os.File
	done <-chan struct{}
	stop <-chan struct{}
}

func (g *growReader) Read(p []byte) (int, error) {
	for {
		n, err := g.f.Read(p)
		if n > 0 {
			return n, nil
		}
		if err != nil && err != io.EOF {
			return 0, err
		}
		select {
		case <-g.stop:
			return 0, io.EOF
		case <-g.done:
			// file udah lengkap: coba sekali lagi (bisa aja ketulis barusan)
			if n, _ := g.f.Read(p); n > 0 {
				return n, nil
			}
			return 0, io.EOF
		case <-time.After(15 * time.Millisecond):
		}
	}
}

func (s *mp3Stream) decode() {
	defer func() {
		s.mu.Lock()
		s.decoded = true
		s.mu.Unlock()
	}()
	f, err := os.Open(s.path)
	if err != nil {
		return
	}
	defer f.Close()
	dec, err := gomp3.NewDecoder(&growReader{f: f, done: s.done, stop: s.stop})
	if err != nil {
		return
	}
	res := &linResampler{in: dec.SampleRate()}
	buf := make([]byte, 4096)
	for {
		n, err := dec.Read(buf)
		n -= n % 4 // go-mp3 selalu 16-bit stereo: 4 byte per sampel
		if n > 0 {
			mono := make([]float32, n/4)
			for i := range mono {
				l := int16(uint16(buf[4*i]) | uint16(buf[4*i+1])<<8)
				r := int16(uint16(buf[4*i+2]) | uint16(buf[4*i+3])<<8)
				mono[i] = (float32(l) + float32(r)) / 65536
			}
			out := res.process(mono)
			s.mu.Lock()
			if s.closed {
				s.mu.Unlock()
				return
			}
			s.pcm = append(s.pcm, out...)
			s.mu.Unlock()
		}
		if err != nil {
			return
		}
	}
}

func (s *mp3Stream) ReadFrame() ([]float32, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil, io.EOF
	}
	if len(s.pcm) >= meowcaller.FrameSamples {
		f := append([]float32(nil), s.pcm[:meowcaller.FrameSamples]...)
		s.pcm = s.pcm[meowcaller.FrameSamples:]
		return f, nil
	}
	if s.decoded {
		if len(s.pcm) > 0 {
			f := s.pcm
			s.pcm = nil
			return f, nil // sisa terakhir; meowcaller yang nambal jadi 1 frame penuh
		}
		return nil, io.EOF
	}
	return []float32{}, nil // belum nyampe: hening dulu frame ini
}

func (s *mp3Stream) Close() error {
	s.mu.Lock()
	s.closed = true
	s.pcm = nil
	s.mu.Unlock()
	s.stopOnce.Do(func() { close(s.stop) })
	return nil
}

// linResampler: ubah sample rate ke 16 kHz (interpolasi linear), nyambung
// antar potongan biar gak ada klik di sambungan.
type linResampler struct {
	in   int
	pos  float64 // posisi baca (dalam sampel input) buat sampel output berikutnya
	last float32
	have bool
}

func (r *linResampler) process(x []float32) []float32 {
	if len(x) == 0 {
		return nil
	}
	if r.in == meowcaller.SampleRate {
		return x
	}
	src := x
	base := 0.0
	if r.have {
		src = append([]float32{r.last}, x...)
		base = 1
	}
	step := float64(r.in) / float64(meowcaller.SampleRate)
	var out []float32
	for {
		idx := r.pos + base
		i := int(idx)
		if i+1 >= len(src) {
			break
		}
		fr := float32(idx - float64(i))
		out = append(out, src[i]*(1-fr)+src[i+1]*fr)
		r.pos += step
	}
	r.pos -= float64(len(x))
	r.last = x[len(x)-1]
	r.have = true
	return out
}
