use super::*;
use crate::media_files::{ext, file_mime, hash_file};
use url::Url;

pub(super) const FOLDERS: &str = "_media_folders";
pub(super) const VIDEO_LIMIT: u64 = 16 * 1024 * 1024 * 1024;
pub(super) const FILE_LIMIT: u64 = 256 * 1024 * 1024;

pub(super) fn canonical_video_url(raw: &str) -> Result<String> {
    let raw = raw.trim();
    let invalid = "Укажите полную ссылку на видео с http:// или https:// без логина и пароля.";
    if raw.len() > 8192
        || raw.chars().any(char::is_whitespace)
        || !raw.to_ascii_lowercase().starts_with("https://")
            && !raw.to_ascii_lowercase().starts_with("http://")
    {
        return Err(invalid.into());
    }
    let url = Url::parse(raw).map_err(|_| invalid)?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || raw.contains('\\')
    {
        return Err(invalid.into());
    }
    Ok(url.to_string())
}
pub(super) fn url_hash(url: &str) -> String {
    digest(format!("video-url:{url}").as_bytes())
}
pub(super) fn validate_source(d: &Data, m: &Value) -> Result<()> {
    if !s(m, "video_url").is_empty() {
        let url = canonical_video_url(s(m, "video_url"))?;
        if s(m, "kind") != "video"
            || !s(m, "file").is_empty()
            || !s(m, "thumb").is_empty()
            || !s(m, "folder_id").is_empty()
            || url != s(m, "video_url")
            || url_hash(&url) != s(m, "sha256")
        {
            return Err("Неверная ссылка на видеозапись".into());
        }
    }
    if !s(m, "folder_id").is_empty() || !s(m, "linked_path").is_empty() {
        let folder = d
            .get(FOLDERS)
            .and_then(|f| f.get(s(m, "folder_id")))
            .ok_or("Папка материала не подключена")?;
        let rel = s(m, "linked_path");
        if rel.is_empty()
            || rel.contains([':', '\\'])
            || rel.split('/').any(|s| matches!(s, "" | "." | ".."))
            || !s(m, "file").is_empty()
            || !s(m, "thumb").is_empty()
            || !s(m, "video_url").is_empty()
            || !["photo", "video"].contains(&s(folder, "kind"))
            || !file_mime(Path::new(rel)).starts_with(if s(folder, "kind") == "video" {
                "video/"
            } else {
                "image/"
            })
        {
            return Err("Некорректный путь в подключённой папке".into());
        }
    }
    Ok(())
}
pub(super) fn relative_to(path: &Path, root: &Path, recursive: bool) -> Result<String> {
    let rel = path
        .strip_prefix(root)
        .map_err(|_| "Файл находится вне подключённой папки")?;
    if rel.as_os_str().is_empty() || !recursive && rel.components().count() != 1 {
        return Err("Файл находится вне выбранного уровня папки".into());
    }
    let parts = rel
        .components()
        .map(|c| match c {
            std::path::Component::Normal(part) => {
                part.to_str().ok_or("Не удалось прочитать имя файла")
            }
            _ => Err("Недопустимый путь"),
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if parts.iter().any(|v| v.contains([':', '\\'])) {
        return Err("Недопустимое имя файла".into());
    }
    Ok(parts.join("/"))
}
fn resolve_in(root: &Path, m: &Value) -> Result<PathBuf> {
    let missing = || {
        format!(
            "Оригинал «{}» недоступен. Подключите диск или укажите новое расположение папки.",
            s(m, "filename")
        )
    };
    let root = root.canonicalize().map_err(|_| missing())?;
    let path = root
        .join(s(m, "linked_path"))
        .canonicalize()
        .map_err(|_| missing())?;
    if !path.starts_with(&root) || !path.is_file() || file_mime(&path) != s(m, "mime") {
        return Err(missing());
    }
    Ok(path)
}
pub(super) fn compatible(kind: &str, path: &Path) -> bool {
    let mime = file_mime(path);
    match kind {
        "photo" => mime.starts_with("image/"),
        "video" => mime.starts_with("video/"),
        "document" => !mime.starts_with("video/"),
        _ => false,
    }
}

impl Engine {
    pub(super) fn import_video_stream(
        &self,
        source: &mut impl Read,
        target: &Path,
        expected: &str,
    ) -> Result<()> {
        let tmp = self.root.join("media").join(format!(".{}.part", id()));
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        let result = (|| -> Result<()> {
            let mut hash = Sha256::new();
            let mut total = 0u64;
            let mut buffer = [0u8; 65536];
            loop {
                let count = source.read(&mut buffer).map_err(|e| e.to_string())?;
                if count == 0 {
                    break;
                }
                total += count as u64;
                if total > VIDEO_LIMIT {
                    return Err("Видео превышает 16 ГБ".into());
                }
                hash.update(&buffer[..count]);
                output
                    .write_all(&buffer[..count])
                    .map_err(|e| e.to_string())?;
            }
            if total == 0 || format!("{:x}", hash.finalize()) != expected {
                return Err("Контрольная сумма видео не совпадает".into());
            }
            output.sync_all().map_err(|e| e.to_string())?;
            drop(output);
            if target.exists() {
                if hash_file(target)?.0 != expected {
                    return Err("Файл с таким именем уже существует и отличается".into());
                }
                return Ok(());
            }
            fs::rename(&tmp, target).map_err(|e| e.to_string())
        })();
        let _ = fs::remove_file(tmp);
        result
    }
    pub(super) fn add_video_url(&mut self, p: &Value) -> Result<Value> {
        self.check_import_tree(p)?;
        let url = canonical_video_url(s(p, "url"))?;
        let hash = url_hash(&url);
        let mut d = self.data()?;
        if let Some(existing) = rows(&d, "media").find(|m| s(m, "video_url") == url) {
            if maintenance::trashed(existing) {
                return Err("Эта ссылка уже есть в корзине. Восстановите видео в разделе «Дубли и корзина».".into());
            }
            return Ok(json!({"id":s(existing,"id"),"reused":true}));
        }
        let mid = id();
        let host = Url::parse(&url)
            .unwrap()
            .host_str()
            .unwrap_or_default()
            .to_owned();
        let title = if s(p, "title").trim().is_empty() {
            format!("Видео · {host}")
        } else {
            s(p, "title").trim().to_owned()
        };
        put(
            &mut d,
            "media",
            json!({"id":mid,"kind":"video","video_url":url,"title":title,
            "file":"","thumb":"","filename":"","mime":"video/uri","sha256":hash,"description":"",
            "date":"","place":"","source_id":"","created_at":now(),"imported_at":now()}),
        );
        self.commit(&d, "Добавлена ссылка на видео")?;
        Ok(json!({"id":mid,"reused":false}))
    }
    pub(super) fn link_config(&self, d: &Data, p: &Value) -> Result<Option<Value>> {
        let Some(input) = p.get("link").filter(|v| !v.is_null()) else {
            return Ok(None);
        };
        let kind = s(p, "kind");
        if !["photo", "video"].contains(&kind) || !input.is_object() {
            return Err("Подключить можно папку с фото или видео".into());
        }
        let raw = Path::new(s(input, "path"));
        if !raw.is_absolute() {
            return Err("Укажите полный путь к папке".into());
        }
        let root = raw
            .canonicalize()
            .map_err(|_| "Папка недоступна. Подключите диск или измените путь.")?;
        self.check_external_root(&root)?;
        let existing =
            rows(d, FOLDERS).find(|f| s(f, "kind") == kind && Path::new(s(f, "path")) == root);
        if !s(input, "id").is_empty() && !existing.is_some_and(|f| s(f, "id") == s(input, "id")) {
            return Err("Расположение папки изменилось. Повторите обновление.".into());
        }
        let recursive = input["recursive"].as_bool().unwrap_or(false);
        let fid = existing.map(|v| s(v, "id").to_owned()).unwrap_or_else(id);
        Ok(Some(
            json!({"id":fid,"path":root,"kind":kind,"recursive":recursive,
            "name":root.file_name().unwrap_or_default().to_string_lossy()}),
        ))
    }
    fn check_external_root(&self, root: &Path) -> Result<()> {
        let archive = self.root.canonicalize().map_err(|e| e.to_string())?;
        if !root.is_dir() || root.starts_with(&archive) || archive.starts_with(root) {
            return Err(
                "Выберите отдельную папку вне семейного архива и не содержащую его.".into(),
            );
        }
        Ok(())
    }
    pub(super) fn relocate_folder(&mut self, p: &Value) -> Result<Value> {
        self.check_import_tree(p)?;
        let mut d = self.data()?;
        let fid = s(p, "id");
        let folder = d
            .get(FOLDERS)
            .and_then(|f| f.get(fid))
            .ok_or("Папка не найдена")?;
        let root = Path::new(s(p, "path"))
            .canonicalize()
            .map_err(|_| "Папка недоступна")?;
        self.check_external_root(&root)?;
        if rows(&d, FOLDERS).any(|f| {
            s(f, "id") != fid
                && s(f, "kind") == s(folder, "kind")
                && Path::new(s(f, "path")) == root
        }) {
            return Err("Эта папка уже подключена".into());
        }
        let mut found = 0;
        let mut missed = 0;
        for m in rows(&d, "media").filter(|m| s(m, "folder_id") == fid) {
            match resolve_in(&root, m) {
                Ok(path) if hash_file(&path)?.0 == s(m, "sha256") => found += 1,
                Ok(_) => {
                    return Err(format!(
                        "«{}» имеет другое содержимое. Путь не изменён.",
                        s(m, "filename")
                    ))
                }
                Err(_) => missed += 1,
            }
        }
        if found == 0 && missed > 0 {
            return Err("В выбранной папке не найдены прежние файлы. Путь не изменён.".into());
        }
        let folder = d.get_mut(FOLDERS).unwrap().get_mut(fid).unwrap();
        folder["path"] = json!(root);
        folder["name"] = json!(root.file_name().unwrap_or_default().to_string_lossy());
        self.commit(&d, "Изменено расположение подключённой папки")?;
        Ok(json!({"found":found,"missing":missed}))
    }
    pub(super) fn original(&self, d: &Data, m: &Value) -> Result<PathBuf> {
        if !s(m, "video_url").is_empty() {
            return Err("Это ссылка на видео в интернете. Локального оригинала нет.".into());
        }
        if s(m, "folder_id").is_empty() {
            return self.safe_file(s(m, "file"));
        }
        validate_source(d, m)?;
        let folder = &d[FOLDERS][s(m, "folder_id")];
        let path = resolve_in(Path::new(s(folder, "path")), m)?;
        if m["size"]
            .as_u64()
            .is_some_and(|size| fs::metadata(&path).map_or(true, |meta| meta.len() != size))
        {
            return Err(format!(
                "Файл «{}» изменён. Проверьте исходную папку.",
                s(m, "filename")
            ));
        }
        Ok(path)
    }
    pub(super) fn file_for_export(&self, d: &Data, m: &Value) -> Result<PathBuf> {
        let path = self.original(d, m)?;
        if !s(m, "folder_id").is_empty() && hash_file(&path)?.0 != s(m, "sha256") {
            return Err(format!(
                "Файл «{}» изменился. Проверьте оригинал в подключённой папке.",
                s(m, "filename")
            ));
        }
        Ok(path)
    }
    pub(super) fn package_media(m: &Value) -> Result<Value> {
        let mut clone = m.clone();
        if !s(m, "folder_id").is_empty() {
            let ext = ext(Path::new(s(m, "linked_path")))?;
            clone["file"] = json!(format!("media/{}.{ext}", s(m, "sha256")));
            for key in ["linked_path", "folder_id"] {
                clone.as_object_mut().unwrap().remove(key);
            }
        }
        Ok(clone)
    }
    // Reading a thumbnail or a video range must not deserialize the entire archive.
    pub(super) fn media_record(&self, mid: &str) -> Result<(Data, Value)> {
        let read = |kind: &str, key: &str| -> Result<Value> {
            let text: String = self
                .conn
                .query_row(
                    "SELECT data FROM entities WHERE kind=?1 AND id=?2",
                    params![kind, key],
                    |row| row.get(0),
                )
                .map_err(|_| "Материал или его папка не найдены")?;
            serde_json::from_str(&text).map_err(|e| e.to_string())
        };
        let m = read("media", mid)?;
        let mut d = Data::new();
        if !s(&m, "folder_id").is_empty() {
            put(&mut d, FOLDERS, read(FOLDERS, s(&m, "folder_id"))?);
        }
        Ok((d, m))
    }
    pub fn local_video(&self, tree: &str, mid: &str) -> Result<(PathBuf, String)> {
        if tree.is_empty() || tree != self.meta("tree_id") {
            return Err("Изменился открытый архив".into());
        }
        let (d, m) = self.media_record(mid)?;
        if maintenance::trashed(&m) || !s(&m, "video_url").is_empty() {
            return Err("Видео недоступно".into());
        }
        let source = self.original(&d, &m)?;
        let path = source
            .canonicalize()
            .map_err(|_| "Видеофайл отсутствует или диск отключён")?;
        let mime = file_mime(&path);
        if !path.is_file()
            || !mime.starts_with("video/")
            || (s(&m, "kind") != "video"
                && !s(&m, "mime").starts_with("video/")
                && !file_mime(Path::new(s(&m, "filename"))).starts_with("video/"))
        {
            return Err("Выберите локальное видео".into());
        }
        if s(&m, "folder_id").is_empty()
            && !path.starts_with(
                self.root
                    .canonicalize()
                    .map_err(|e| e.to_string())?
                    .join("media"),
            )
        {
            return Err("Файл находится вне архива".into());
        }
        Ok((path, mime.into()))
    }
}
