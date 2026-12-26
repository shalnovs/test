//! Explicit download of a direct media link. Web pages are stored separately as bookmarks.
use super::{
    id,
    media_sources::{canonical_video_url, VIDEO_LIMIT},
    Result,
};
use reqwest::{blocking::Client, redirect::Policy};
use std::{
    fs::File,
    io::{Read, Write},
    path::PathBuf,
    time::Duration,
};

pub struct StagedVideo {
    _dir: tempfile::TempDir,
    pub path: PathBuf,
    pub token: String,
}

fn extension(header: &[u8], mime: &str) -> Option<&'static str> {
    if header.get(4..8) == Some(b"ftyp") {
        if matches!(
            header.get(8..12),
            Some(b"heic" | b"avif" | b"mif1" | b"heix" | b"av01" | b"hevc" | b"M4A ")
        ) {
            return None;
        }
        return Some(
            if mime == "video/quicktime" || header.get(8..12) == Some(b"qt  ") {
                "mov"
            } else {
                "mp4"
            },
        );
    }
    if header.starts_with(b"\x1a\x45\xdf\xa3") {
        return Some(
            if mime == "video/webm" || header.windows(4).any(|w| w == b"webm") {
                "webm"
            } else {
                "mkv"
            },
        );
    }
    if header.starts_with(b"RIFF") && header.get(8..12) == Some(b"AVI ") {
        return Some("avi");
    }
    if header.starts_with(b"OggS") && mime == "video/ogg" {
        return Some("ogv");
    }
    if header.starts_with(b"\0\0\x01\xba") {
        return Some("mpeg");
    }
    if header.starts_with(b"FLV\x01") {
        return Some("flv");
    }
    if header.starts_with(b"\x30\x26\xb2\x75\x8e\x66\xcf\x11") && mime == "video/x-ms-wmv" {
        return Some("wmv");
    }
    None
}

fn stage(
    input: &mut impl Read,
    mime: &str,
    title: &str,
    length: Option<u64>,
) -> Result<StagedVideo> {
    if length.is_some_and(|v| v > VIDEO_LIMIT) {
        return Err("Видеофайл больше 16 ГБ.".into());
    }
    let invalid="По ссылке нет поддерживаемого видеофайла. Для страницы видеосервиса выберите «Сохранить ссылку».";
    if mime.starts_with("text/") || mime.starts_with("image/") || mime.starts_with("audio/") {
        return Err(invalid.into());
    }
    let mut header = Vec::new();
    input
        .take(512)
        .read_to_end(&mut header)
        .map_err(|_| "Не удалось прочитать начало видео")?;
    let ext = extension(&header, mime).ok_or(invalid)?;
    let clean: String = title
        .trim()
        .chars()
        .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
        .take(68)
        .collect();
    let mut name = clean.trim_matches(['.', ' ']).to_string();
    if name.to_lowercase().ends_with(&format!(".{ext}")) {
        name.truncate(name.len() - ext.len() - 1);
    }
    if name.is_empty() {
        name = "Видео из интернета".into();
    }
    if matches!(
        name.split('.')
            .next()
            .unwrap_or("")
            .to_ascii_uppercase()
            .as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        name.insert(0, '_');
    }
    let dir = tempfile::Builder::new()
        .prefix("rodoslovnaya-video-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let path = dir.path().join(format!("{name}.{ext}"));
    let mut file = File::create_new(&path).map_err(|e| e.to_string())?;
    file.write_all(&header).map_err(|e| e.to_string())?;
    let bytes = header.len() as u64
        + std::io::copy(
            &mut input.take(VIDEO_LIMIT + 1 - header.len() as u64),
            &mut file,
        )
        .map_err(|_| "Загрузка прервалась. Проверьте соединение и свободное место на диске.")?;
    if bytes > VIDEO_LIMIT || length.is_some_and(|n| n != bytes) {
        return Err("Видеофайл загружен не полностью или больше 16 ГБ.".into());
    }
    file.sync_all().map_err(|e| e.to_string())?;
    Ok(StagedVideo {
        _dir: dir,
        path,
        token: id(),
    })
}

pub fn fetch(url: &str, title: &str) -> Result<StagedVideo> {
    let url = canonical_video_url(url)?;
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(3600))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() >= 8
                || canonical_video_url(attempt.url().as_str()).is_err()
                || (attempt.url().scheme() == "http"
                    && attempt
                        .previous()
                        .last()
                        .is_some_and(|previous| previous.scheme() == "https"))
            {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|_| "Не удалось подготовить загрузку видео")?;
    let mut response = client
        .get(&url)
        .send()
        .map_err(|_| "Не удалось загрузить видео. Проверьте ссылку и интернет-соединение.")?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "Сервер не отдал файл (HTTP {}). Попробуйте сохранить ссылку.",
            response.status().as_u16()
        ));
    }
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let length = response.content_length();
    let title = if title.trim().is_empty() {
        response
            .url()
            .host_str()
            .unwrap_or("Видео из интернета")
            .to_owned()
    } else {
        title.into()
    };
    stage(&mut response, &mime, &title, length)
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIXTURE: &[u8] = b"\0\0\0\x18ftypisom\0\0\0\x02isomiso2";
    #[test]
    fn pages_images_and_incomplete_downloads_are_rejected() {
        assert!(stage(&mut &b"<html>watch</html>"[..], "video/mp4", "", None).is_err());
        assert!(stage(
            &mut &b"\0\0\0\x18ftypheic"[..],
            "application/octet-stream",
            "",
            None
        )
        .is_err());
        assert!(stage(&mut &FIXTURE[..], "video/mp4", "", Some(555)).is_err());
        assert!(stage(&mut &FIXTURE[..], "video/mp4", "", Some(VIDEO_LIMIT + 1)).is_err());
    }
    #[test]
    fn direct_http_download_is_staged_privately_then_cleaned_up() {
        use std::net::TcpListener;
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = socket.local_addr().unwrap();
        let worker = std::thread::spawn(move || {
            let (mut conn, _) = socket.accept().unwrap();
            let mut buf = [0; 2048];
            let _ = conn.read(&mut buf).unwrap();
            write!(conn,"HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",FIXTURE.len()).unwrap();
            conn.write_all(FIXTURE).unwrap();
        });
        let staged = fetch(&format!("http://{addr}/watch?secret=abc"), "../Семья").unwrap();
        let path = staged.path.clone();
        assert_eq!(path.file_name().unwrap(), "Семья.mp4");
        assert_eq!(std::fs::read(&path).unwrap(), FIXTURE);
        drop(staged);
        assert!(!path.exists());
        worker.join().unwrap();
    }
}
