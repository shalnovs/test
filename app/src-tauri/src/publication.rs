//! The public HTTP server owns a single immutable HTML snapshot.
//! It is deliberately independent of the Tauri commands, SQLite and the filesystem.
use http_body_util::Full;
use hyper::{body::Bytes, service::service_fn, Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use std::{
    convert::Infallible,
    fs,
    io::Write,
    net::{Ipv4Addr, TcpListener, UdpSocket},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

const LIFETIME: Duration = Duration::from_secs(8 * 3600);
const INSERT: &str = "__FAMILY_READER_PAYLOAD__";
type ApiResult = Result<Value, String>;

#[cfg(not(debug_assertions))]
fn template() -> Result<String, String> {
    Ok(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../target/reader/index.html"
    ))
    .to_string())
}
#[cfg(debug_assertions)]
fn template() -> Result<String, String> {
    fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../target/reader/index.html"
    ))
    .map_err(|_| "Сначала соберите веб-версию летописи".into())
}

fn compose(template: &str, payload: &Value) -> Result<String, String> {
    if payload["format"] != "letopis/1"
        || (!payload["encrypted"].is_boolean())
        || !payload["content"].is_string()
        || template.matches(INSERT).count() != 1
    {
        return Err("Не удалось подготовить страницу летописи".into());
    }
    let data = serde_json::to_string(payload).map_err(|e| e.to_string())?;
    if data.len() > 96 * 1024 * 1024 {
        return Err("Публикация слишком велика. Выберите меньше фотографий.".into());
    }
    // Even a name containing a closing script tag remains plain data.
    Ok(template.replacen(
        INSERT,
        &data
            .replace('<', "\\u003c")
            .replace('>', "\\u003e")
            .replace('&', "\\u0026"),
        1,
    ))
}
fn save_site(parent: &str, html: &str) -> ApiResult {
    let parent = Path::new(parent);
    if !parent.is_absolute() || !parent.is_dir() {
        return Err("Выберите существующую папку для сайта.".into());
    }
    let folder = parent.join(format!(
        "rodoslovnaya-{}",
        &Uuid::new_v4().simple().to_string()[..10]
    ));
    fs::create_dir(&folder).map_err(|e| e.to_string())?;
    let file = folder.join("index.html");
    let result = (|| {
        let mut f = fs::File::create_new(&file)?;
        f.write_all(html.as_bytes())?;
        f.sync_all()
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&file);
        let _ = fs::remove_dir(&folder);
        return Err(e.to_string());
    }
    Ok(json!({"path":file,"folder":folder,"bytes":html.len()}))
}

fn local_ip() -> Result<Ipv4Addr, String> {
    let err="Не найден адрес домашней сети. Проверьте подключение или выберите просмотр на этом компьютере.";
    // Route lookup only. No datagram is sent.
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|_| err)?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 80)).map_err(|_| err)?;
    match socket.local_addr().map_err(|_| err)?.ip() {
        std::net::IpAddr::V4(ip) if ip.is_private() => Ok(ip),
        _ => Err(err.into()),
    }
}

struct Site {
    html: Bytes,
    address: String,
    route: String,
}
impl Site {
    fn respond<B>(&self, req: &Request<B>) -> Response<Full<Bytes>> {
        let method = req.method();
        let mut res = Response::builder()
            .header("Cache-Control", "private, no-store, max-age=0")
            .header("X-Content-Type-Options", "nosniff")
            .header("Referrer-Policy", "no-referrer")
            .header("X-Frame-Options", "DENY")
            .header("Cross-Origin-Resource-Policy", "same-origin")
            .header(
                "Content-Security-Policy",
                "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            );
        let status = if method != Method::GET && method != Method::HEAD {
            res = res.header("Allow", "GET, HEAD");
            StatusCode::METHOD_NOT_ALLOWED
        } else if req.uri().path_and_query().map(|p| p.as_str()) != Some(self.route.as_str())
            || req.headers().get("host").and_then(|h| h.to_str().ok())
                != Some(self.address.as_str())
        {
            StatusCode::NOT_FOUND
        } else {
            res = res
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Content-Length", self.html.len());
            StatusCode::OK
        };
        let bytes = if status == StatusCode::OK && method == Method::GET {
            self.html.clone()
        } else {
            Bytes::new()
        };
        res.status(status).body(Full::new(bytes)).unwrap()
    }
}
struct Session {
    info: Value,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

fn listen(ip: Ipv4Addr, html: String, port: u16, ttl: Duration) -> Result<Session, String> {
    let listener =
        TcpListener::bind((ip, port)).map_err(|e| format!("Не удалось открыть доступ. {e}"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let address = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .to_string();
    let route = format!("/book/{}/", Uuid::new_v4().simple());
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let info = json!({"url":format!("http://{address}{route}"),"lan":!ip.is_loopback(),
        "expires":(now+ttl).as_secs(),"bytes":html.len()});
    let site = Arc::new(Site {
        html: html.into(),
        address,
        route,
    });
    let stop = Arc::new(AtomicBool::new(false));
    let done = stop.clone();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let listener = {
        let _guard = runtime.enter();
        tokio::net::TcpListener::from_std(listener).map_err(|e| e.to_string())?
    };
    let worker=thread::Builder::new().name("family-reader".into()).spawn(move||{
        let started=Instant::now();
        runtime.block_on(async move {
            let clients=Arc::new(tokio::sync::Semaphore::new(24));
            while !done.load(Ordering::Acquire) && started.elapsed()<ttl{
                let (stream,peer)=match tokio::time::timeout(Duration::from_millis(120),listener.accept()).await {
                    Ok(Ok(pair))=>pair,
                    Ok(Err(_))=>break,
                    Err(_)=>continue,
                };
                if !matches!(peer.ip(), std::net::IpAddr::V4(v) if v.is_loopback() || v.is_private()){continue}
                let Ok(permit)=clients.clone().try_acquire_owned() else {continue};
                let site=site.clone();
                tokio::spawn(async move{
                    let _permit=permit;
                    let service=service_fn(move|req:Request<hyper::body::Incoming>|{
                        let response=site.respond(&req);
                        async move{ Ok::<_,Infallible>(response) }
                    });
                    let http=hyper::server::conn::http1::Builder::new()
                        .keep_alive(false).max_buf_size(16384).serve_connection(TokioIo::new(stream),service);
                    let _=tokio::time::timeout(Duration::from_secs(90),http).await;
                });
            }
        });
    }).map_err(|e|e.to_string())?;
    Ok(Session {
        info,
        stop,
        worker: Some(worker),
    })
}

#[derive(Default)]
pub(super) struct Publisher(Mutex<Option<Session>>);
impl Publisher {
    pub fn stop(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
    pub fn handle(&self, op: &str, data: &Value) -> ApiResult {
        match op {
            "site_stop" => {
                self.stop();
                Ok(Value::Null)
            }
            "site_status" => {
                let mut state = self.0.lock().map_err(|e| e.to_string())?;
                if state
                    .as_ref()
                    .and_then(|s| s.worker.as_ref())
                    .is_some_and(|w| w.is_finished())
                {
                    state.take();
                }
                Ok(state.as_ref().map_or(Value::Null, |s| s.info.clone()))
            }
            "site_save" | "site_start" => {
                let html = compose(&template()?, &data["snapshot"])?;
                if op == "site_save" {
                    return save_site(data["path"].as_str().unwrap_or_default(), &html);
                }
                let ip = if data["lan"] == true {
                    local_ip()?
                } else {
                    Ipv4Addr::LOCALHOST
                };
                let new = listen(ip, html, 0, LIFETIME)?;
                let info = new.info.clone();
                self.0.lock().map_err(|e| e.to_string())?.replace(new);
                Ok(info)
            }
            _ => Err("Неизвестная команда публикации".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Read, net::TcpStream};
    fn request(addr: &str, method: &str, route: &str, host: &str) -> String {
        let mut socket = TcpStream::connect(addr).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(4)))
            .unwrap();
        write!(
            socket,
            "{method} {route} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let mut result = String::new();
        socket.read_to_string(&mut result).unwrap();
        result
    }
    #[test]
    fn server_exposes_only_one_read_only_page_and_releases_port() {
        let session = listen(Ipv4Addr::LOCALHOST, "safe sample".into(), 0, LIFETIME).unwrap();
        let url = tauri::Url::parse(session.info["url"].as_str().unwrap()).unwrap();
        let addr = format!("127.0.0.1:{}", url.port().unwrap());
        let page = request(&addr, "GET", url.path(), &addr);
        assert!(page.starts_with("HTTP/1.1 200") && page.ends_with("safe sample"));
        assert!(page.to_ascii_lowercase().contains("no-store"));
        let head = request(&addr, "HEAD", url.path(), &addr);
        assert!(head.starts_with("HTTP/1.1 200") && !head.contains("safe sample"));
        for method in ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"] {
            let reply = request(&addr, method, url.path(), &addr);
            assert!(reply.starts_with("HTTP/1.1 405") && !reply.contains("safe sample"));
        }
        for route in [
            "/",
            "/api",
            "/data/family.sqlite",
            "/media/1.jpg",
            "/book/other/",
        ] {
            assert!(request(&addr, "GET", route, &addr).starts_with("HTTP/1.1 404"));
        }
        assert!(request(&addr, "GET", url.path(), "another.invalid").starts_with("HTTP/1.1 404"));
        drop(session);
        assert!(TcpListener::bind(&addr).is_ok());
    }
    #[test]
    fn web_snapshot_cannot_close_its_data_element() {
        let json =
            json!({"format":"letopis/1","encrypted":false,"content":"</script><b>A & B</b>"});
        let site = compose(INSERT, &json).unwrap();
        assert!(!site.contains('<'));
        assert_eq!(serde_json::from_str::<Value>(&site).unwrap(), json);
        assert!(compose("", &json).is_err());
    }
    #[test]
    fn publishing_creates_a_new_directory_without_overwriting() {
        let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
        fs::create_dir(&path).unwrap();
        let mut sites = vec![];
        for text in ["page-one", "page-two"] {
            let result = save_site(path.to_str().unwrap(), text).unwrap();
            let file = std::path::PathBuf::from(result["path"].as_str().unwrap());
            assert!(file.starts_with(&path));
            sites.push((file, text))
        }
        for (file, text) in sites {
            assert_eq!(fs::read_to_string(&file).unwrap(), text);
            fs::remove_file(&file).unwrap();
            fs::remove_dir(file.parent().unwrap()).unwrap();
        }
        fs::remove_dir(&path).unwrap();
    }
}
