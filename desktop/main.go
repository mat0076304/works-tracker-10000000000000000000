// برنامج سطح المكتب: يشغّل الواجهة المضمّنة على منفذ محلي ويفتحها في نافذة تطبيق (Edge أو Chrome).
// لا يحتاج تثبيتاً ولا صلاحيات مدير. البيانات تُحفظ في %LOCALAPPDATA%\WorksTracker.
package main

import (
	"embed"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed all:web
var webFS embed.FS

// منفذ ثابت حتى يبقى «origin» المتصفح ثابتاً وتبقى البيانات المحفوظة (localStorage) كما هي.
const addr = "127.0.0.1:47831"

const pingScript = `<script>setInterval(function(){fetch('/__ping',{cache:'no-store'}).catch(function(){})},4000);fetch('/__ping').catch(function(){});</script>`

func main() {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		// نسخة أخرى تعمل بالفعل: افتح نافذة جديدة لها فقط.
		openWindow()
		return
	}

	sub, _ := fs.Sub(webFS, "web")
	files := http.FileServer(http.FS(sub))
	var lastPing atomic.Int64
	lastPing.Store(time.Now().UnixNano())
	var seen atomic.Bool

	mux := http.NewServeMux()
	mux.HandleFunc("/__ping", func(w http.ResponseWriter, r *http.Request) {
		lastPing.Store(time.Now().UnixNano())
		seen.Store(true)
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			b, err := fs.ReadFile(sub, "index.html")
			if err != nil {
				http.Error(w, "index.html missing", 500)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			_, _ = w.Write([]byte(strings.Replace(string(b), "</body>", pingScript+"</body>", 1)))
			return
		}
		files.ServeHTTP(w, r)
	})

	go func() { _ = http.Serve(ln, mux) }()
	if os.Getenv("WORKS_NO_BROWSER") == "" {
		openWindow()
	}

	// أغلق الخادم بعد إغلاق النافذة (انقطاع النبض 20 ثانية)، أو إن لم تُفتح خلال دقيقة.
	for {
		time.Sleep(2 * time.Second)
		idle := time.Since(time.Unix(0, lastPing.Load()))
		if (seen.Load() && idle > 20*time.Second) || (!seen.Load() && idle > 60*time.Second) {
			return
		}
	}
}

func openWindow() {
	url := "http://" + addr + "/"
	if runtime.GOOS != "windows" {
		_ = exec.Command("xdg-open", url).Start()
		return
	}
	profile := filepath.Join(os.Getenv("LOCALAPPDATA"), "WorksTracker", "profile")
	_ = os.MkdirAll(profile, 0o755)
	args := []string{"--app=" + url, "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--window-size=1200,860"}

	pf, pf86, local := os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LOCALAPPDATA")
	candidates := []string{
		filepath.Join(pf86, `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(pf, `Microsoft\Edge\Application\msedge.exe`),
		filepath.Join(pf, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(pf86, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(local, `Google\Chrome\Application\chrome.exe`),
	}
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			if exec.Command(c, args...).Start() == nil {
				return
			}
		}
	}
	// لا يوجد Edge ولا Chrome: افتح المتصفح الافتراضي.
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}
