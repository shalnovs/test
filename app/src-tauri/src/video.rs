use super::AppState;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
};
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::Manager;

const CHUNK: u64 = 2 * 1024 * 1024;

fn interval(range: Option<&str>, size: u64) -> Option<(u64, u64)> {
    if size == 0 {
        return None;
    }
    let Some(raw) = range else {
        return Some((0, size.min(CHUNK) - 1));
    };
    let (left, right) = raw.trim().strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if left.is_empty() {
        let tail = right.parse::<u64>().ok()?;
        if tail == 0 {
            return None;
        }
        (size.saturating_sub(tail), size - 1)
    } else {
        let start = left.parse::<u64>().ok()?;
        (
            start,
            if right.is_empty() {
                size - 1
            } else {
                right.parse::<u64>().ok()?.min(size - 1)
            },
        )
    };
    if start > end || start >= size {
        return None;
    }
    Some((start, end.min(start.saturating_add(CHUNK - 1))))
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(status).body(vec![]).unwrap()
}

fn serve(
    path: &Path,
    mime: &str,
    request: &Request<Vec<u8>>,
) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let range = request
        .headers()
        .get(header::RANGE)
        .map(|value| value.to_str().unwrap_or(""));
    let Some((start, end)) = interval(range, size) else {
        return Ok(Response::builder()
            .status(416)
            .header(header::CONTENT_RANGE, format!("bytes */{size}"))
            .body(vec![])
            .unwrap());
    };
    let head = request.method() == Method::HEAD;
    let partial = range.is_some() || (!head && end + 1 < size);
    let count = if head && range.is_none() {
        size
    } else {
        end - start + 1
    };
    let mut response = Response::builder()
        .status(if partial { 206 } else { 200 })
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, count)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header("X-Content-Type-Options", "nosniff");
    if partial {
        response = response.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    let mut bytes = vec![];
    if !head {
        file.seek(SeekFrom::Start(start))?;
        bytes.resize(count as usize, 0);
        file.read_exact(&mut bytes)?;
    }
    Ok(response.body(bytes).unwrap())
}

pub fn handler(app: &tauri::AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return empty(StatusCode::METHOD_NOT_ALLOWED);
    }
    if request.uri().path() != "/stream" {
        return empty(StatusCode::NOT_FOUND);
    }
    let Ok(url) = tauri::Url::parse(&format!(
        "familyvideo://localhost/stream?{}",
        request.uri().query().unwrap_or("")
    )) else {
        return empty(StatusCode::BAD_REQUEST);
    };
    let params = url
        .query_pairs()
        .collect::<std::collections::HashMap<_, _>>();
    let (Some(tree), Some(mid)) = (params.get("tree"), params.get("id")) else {
        return empty(StatusCode::BAD_REQUEST);
    };
    let Some(state) = app.try_state::<AppState>() else {
        return empty(StatusCode::SERVICE_UNAVAILABLE);
    };
    // Look up a video by its archive and record. The webview never supplies a filesystem path.
    let resolved = state
        .engine
        .lock()
        .ok()
        .and_then(|engine| engine.local_video(tree, mid).ok());
    let Some((path, mime)) = resolved else {
        return empty(StatusCode::NOT_FOUND);
    };
    serve(&path, &mime, &request).unwrap_or_else(|_| empty(StatusCode::NOT_FOUND))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_video_ranges_and_seeking() {
        assert_eq!(interval(None, CHUNK * 10), Some((0, CHUNK - 1)));
        assert_eq!(interval(Some("bytes=5-"), 50), Some((5, 49)));
        assert_eq!(interval(Some("bytes=-12"), 50), Some((38, 49)));
        assert_eq!(interval(Some("bytes=10-999"), 50), Some((10, 49)));
        assert_eq!(interval(Some("bytes=0-1"), 50), Some((0, 1)));
        for raw in [
            "bytes=0-4,7-8",
            "bytes=12-1",
            "bytes=50-",
            "bytes=-0",
            "bad",
        ] {
            assert_eq!(interval(Some(raw), 50), None);
        }
    }
    #[test]
    fn reads_exact_slice_and_never_loads_entire_video_on_head() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let content = std::fs::read(&path).unwrap();
        let response = serve(
            &path,
            "video/mp4",
            &Request::builder()
                .header("Range", "bytes=3-9")
                .body(vec![])
                .unwrap(),
        )
        .unwrap();
        assert_eq!(response.status(), 206);
        assert_eq!(response.body(), &content[3..10]);
        assert_eq!(
            response.headers()["Content-Range"],
            format!("bytes 3-9/{}", content.len())
        );
        let head = serve(
            &path,
            "video/mp4",
            &Request::builder().method("HEAD").body(vec![]).unwrap(),
        )
        .unwrap();
        assert_eq!(head.headers()["Content-Length"], content.len().to_string());
        assert!(head.body().is_empty());
        let invalid = serve(
            &path,
            "video/mp4",
            &Request::builder()
                .header("Range", "bytes=9999999-")
                .body(vec![])
                .unwrap(),
        )
        .unwrap();
        assert_eq!(invalid.status(), 416);
    }
}
