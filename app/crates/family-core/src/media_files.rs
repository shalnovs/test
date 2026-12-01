use super::*;
const LIMIT: u64 = 256 * 1024 * 1024;
const MAX_FILES: usize = 20_000;

// Small previews avoid loading every original into the album at once.
// Unsupported formats remain importable and use the original as a fallback.
fn preview_jpeg(path: &Path) -> Option<Vec<u8>> {
    use image::ImageDecoder;
    let mut reader = image::ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(30_000);
    limits.max_image_height = Some(30_000);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut image = image::DynamicImage::from_decoder(decoder).ok()?;
    image.apply_orientation(orientation);
    let small = image.thumbnail(640, 640).to_rgb8();
    let mut bytes = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 84)
        .encode_image(&small)
        .ok()?;
    Some(bytes)
}

fn file_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "tif" | "tiff" => "image/tiff",
        "heic" | "heif" => "image/heic",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "txt" => "text/plain",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        _ => "application/octet-stream",
    }
}
fn hash_file(path: &Path) -> Result<(String, u64)> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let m = f.metadata().map_err(|e| e.to_string())?;
    if !m.is_file() || m.len() == 0 || m.len() > LIMIT {
        return Err("Размер файла должен быть от 1 байта до 256 МБ".into());
    }
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    let mut size = 0;
    loop {
        let n = f.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        size += n as u64;
        if size > LIMIT {
            return Err("Файл превысил 256 МБ".into());
        }
        hash.update(&buffer[..n]);
    }
    Ok((format!("{:x}", hash.finalize()), size))
}
fn ext(path: &Path) -> Result<String> {
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("bin")
        .to_lowercase();
    if ext.is_empty() || ext.len() > 12 || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Некорректное расширение файла".into());
    }
    Ok(ext)
}
fn matches(d: &Data, hash: &str) -> Vec<Value> {
    let mut items: Vec<Value> = rows(d, "media")
        .filter(|m| s(m, "sha256") == hash)
        .map(|m| {
            let mut m = m.clone();
            m["marked_count"] = json!(rows(d, "tags")
                .filter(|t| s(t, "media_id") == s(&m, "id"))
                .count());
            m
        })
        .collect();
    items.sort_by_key(maintenance::trashed);
    items
}
fn check_kind(p: &Value) -> Result<&str> {
    let kind = s(p, "kind");
    if !["photo", "document"].contains(&kind) {
        Err("Выберите фотографии или документы".into())
    } else {
        Ok(kind)
    }
}

impl Engine {
    pub(crate) fn scan_media_folder(&self, p: &Value) -> Result<Value> {
        self.check_import_tree(p)?;
        let kind = check_kind(p)?;
        let root = Path::new(s(p, "path"))
            .canonicalize()
            .map_err(|e| format!("Не удалось открыть папку: {e}"))?;
        if !root.is_dir() {
            return Err("Выберите папку с фотографиями".into());
        }
        let recursive = p["recursive"].as_bool().unwrap_or(false);
        let mut pending = vec![(root.clone(), 0usize)];
        let mut visited = BTreeSet::new();
        let mut paths = vec![];
        let mut warnings = vec![];
        while let Some((dir, depth)) = pending.pop() {
            if !visited.insert(dir.clone()) {
                continue;
            }
            if depth > 128 {
                return Err("Слишком много уровней вложенности папок".into());
            }
            let entries = match fs::read_dir(&dir) {
                Ok(v) => v,
                Err(e) => {
                    warnings.push(format!("{}: {e}", dir.display()));
                    continue;
                }
            };
            for entry in entries {
                let entry = match entry {
                    Ok(v) => v,
                    Err(e) => {
                        warnings.push(e.to_string());
                        continue;
                    }
                };
                let meta = match fs::symlink_metadata(entry.path()) {
                    Ok(v) => v,
                    Err(e) => {
                        warnings.push(e.to_string());
                        continue;
                    }
                };
                let mut linked = meta.file_type().is_symlink();
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    linked |= meta.file_attributes() & 0x400 != 0;
                }
                if linked {
                    warnings.push(format!("Ссылка пропущена: {}", entry.path().display()));
                    continue;
                }
                let path = match entry.path().canonicalize() {
                    Ok(v) => v,
                    Err(e) => {
                        warnings.push(e.to_string());
                        continue;
                    }
                };
                if !path.starts_with(&root) {
                    warnings.push(format!(
                        "Файл вне выбранной папки пропущен: {}",
                        path.display()
                    ));
                    continue;
                }
                if meta.is_dir() && recursive {
                    pending.push((path, depth + 1));
                } else if meta.is_file()
                    && (kind == "document" || file_mime(&path).starts_with("image/"))
                {
                    paths.push(path);
                    if paths.len() > MAX_FILES {
                        return Err("В папке больше 20 000 файлов. Выберите меньшую папку.".into());
                    }
                }
            }
        }
        paths.sort();
        Ok(json!({"paths":paths,"warnings":warnings,"recursive":recursive}))
    }
    pub(crate) fn preview_media_batch(&self, p: &Value) -> Result<Value> {
        self.check_import_tree(p)?;
        let kind = check_kind(p)?;
        let paths = p["paths"].as_array().ok_or("Выберите файлы")?;
        if paths.is_empty() || paths.len() > MAX_FILES {
            return Err("Выберите от 1 до 20 000 файлов".into());
        }
        let d = self.data()?;
        let mut seen = BTreeMap::<String, String>::new();
        let mut entries = vec![];
        for (i, path) in paths.iter().enumerate() {
            let key = i.to_string();
            let path = Path::new(path.as_str().ok_or("Некорректный путь файла")?);
            let filename = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let checked: Result<Value> = (|| {
                let path = path.canonicalize().map_err(|e| e.to_string())?;
                ext(&path)?;
                let mime = file_mime(&path);
                if kind == "photo" && !mime.starts_with("image/") {
                    return Err("Это не поддерживаемый формат фотографии".into());
                }
                let (hash, size) = hash_file(&path)?;
                let duplicates = matches(&d, &hash);
                let duplicate_of = seen.get(&hash).cloned();
                seen.entry(hash.clone()).or_insert(key.clone());
                Ok(
                    json!({"key":key,"path":path,"filename":filename,"mime":mime,"sha256":hash,"size":size,"duplicates":duplicates,"duplicate_of":duplicate_of}),
                )
            })();
            entries.push(match checked {
                Ok(v) => v,
                Err(error) => {
                    json!({"key":key,"path":path,"filename":filename,"error":error,"duplicates":[]})
                }
            });
        }
        Ok(
            json!({"entries":entries,"tree_id":self.meta("tree_id"),"archive_hash":snapshot_hash(&d)}),
        )
    }
    pub(crate) fn import_preview_image(&self, p: &Value) -> Result<Value> {
        self.check_import_tree(p)?;
        let path = Path::new(s(p, "path"));
        let (hash, _) = hash_file(path)?;
        if hash != s(p, "sha256") {
            return Err("Файл изменился. Повторите выбор файлов.".into());
        }
        let mime = file_mime(path);
        if !mime.starts_with("image/") {
            return Ok(Value::Null);
        }
        let mut raw = vec![];
        fs::File::open(path)
            .map_err(|e| e.to_string())?
            .take(LIMIT + 1)
            .read_to_end(&mut raw)
            .map_err(|e| e.to_string())?;
        if raw.len() as u64 > LIMIT || digest(&raw) != hash {
            return Err("Файл изменился во время чтения".into());
        }
        Ok(json!(format!("data:{mime};base64,{}", B64.encode(raw))))
    }
    pub(crate) fn import_media_batch(&mut self, p: &Value) -> Result<Value> {
        if s(p, "tree_id") != self.meta("tree_id") {
            return Err("Открыт другой архив. Повторите выбор файлов.".into());
        }
        let kind = check_kind(p)?;
        let mut d = self.data()?;
        if s(p, "archive_hash") != snapshot_hash(&d) {
            return Err("Архив изменился после проверки дублей. Повторите выбор файлов.".into());
        }
        let entries = p["entries"].as_array().ok_or("Нет списка файлов")?;
        if entries.len() > MAX_FILES {
            return Err("Слишком много файлов".into());
        }
        let mut plans: Vec<(PathBuf, String, String, String)> = vec![];
        let mut added = 0;
        let mut reused = 0;
        let mut restored = 0;
        let mut skipped = 0;
        let mut items = vec![];
        for row in entries {
            let action = s(row, "action");
            if action == "skip" {
                skipped += 1;
                items.push(Value::Null);
                continue;
            }
            if !["add", "copy", "use", "restore"].contains(&action) {
                return Err("Выберите действие для каждого дубликата".into());
            }
            let path = Path::new(s(row, "path"))
                .canonicalize()
                .map_err(|e| format!("{}: {e}", s(row, "filename")))?;
            let mime = file_mime(&path);
            if kind == "photo" && !mime.starts_with("image/") {
                return Err("Выбран неподдерживаемый формат фотографии".into());
            }
            let (hash, _) = hash_file(&path)?;
            if hash != s(row, "sha256") {
                return Err(format!("Файл изменился после проверки: {}", path.display()));
            }
            let duplicates = matches(&d, &hash);
            if action == "add" && !duplicates.is_empty() {
                return Err("Появился дубликат. Повторите проверку списка.".into());
            }
            if action == "use" || action == "restore" {
                let found = duplicates
                    .iter()
                    .find(|m| s(m, "id") == s(row, "duplicate_id"))
                    .ok_or("Выбранный дубликат не найден")?;
                let mid = s(found, "id").to_owned();
                if maintenance::trashed(found) {
                    if action != "restore" {
                        return Err("Выбранный файл в корзине. Выберите восстановление.".into());
                    }
                    for key in ["trashed_at", "trash_reason", "merged_into"] {
                        d.get_mut("media")
                            .unwrap()
                            .get_mut(&mid)
                            .unwrap()
                            .as_object_mut()
                            .unwrap()
                            .remove(key);
                    }
                    restored += 1;
                    items.push(json!({"id":mid,"restored":true}));
                } else {
                    reused += 1;
                    items.push(json!({"id":mid,"reused":true}));
                }
                continue;
            }
            let filename = path.file_name().unwrap().to_string_lossy().into_owned();
            let extension = ext(&path)?;
            let rel = format!("media/{hash}.{extension}");
            let mid = id();
            let title = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            put(
                &mut d,
                "media",
                json!({"id":mid,"title":title,"filename":filename,"file":rel,"thumb":"","mime":mime,"sha256":hash,"kind":kind,"description":"","date":"","place":"","source_id":"","created_at":now(),"imported_at":now()}),
            );
            plans.push((path, rel, hash, mid.clone()));
            added += 1;
            items.push(json!({"id":mid}));
        }
        validate(&d)?;
        let mut created = vec![];
        let result = (|| {
            for (source, relative, expected, mid) in plans {
                let target = self.safe_file(&relative)?;
                if target.exists() {
                    if hash_file(&target)?.0 != expected {
                        return Err("В архиве обнаружен повреждённый файл".into());
                    }
                } else {
                    let input = fs::File::open(source).map_err(|e| e.to_string())?;
                    let mut output = fs::OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(&target)
                        .map_err(|e| e.to_string())?;
                    created.push(target.clone());
                    std::io::copy(&mut input.take(LIMIT + 1), &mut output)
                        .map_err(|e| e.to_string())?;
                    output.sync_all().map_err(|e| e.to_string())?;
                    drop(output);
                    if hash_file(&target)?.0 != expected {
                        return Err("Исходный файл изменился во время копирования".into());
                    }
                }
                if s(&d["media"][&mid], "mime").starts_with("image/") {
                    let relative_thumb = format!("thumbs/{expected}.jpg");
                    let thumb = self.safe_file(&relative_thumb)?;
                    if !thumb.exists() {
                        if let Some(bytes) = preview_jpeg(&target) {
                            let mut output = fs::OpenOptions::new()
                                .write(true)
                                .create_new(true)
                                .open(&thumb)
                                .map_err(|e| e.to_string())?;
                            created.push(thumb.clone());
                            output.write_all(&bytes).map_err(|e| e.to_string())?;
                            output.sync_all().map_err(|e| e.to_string())?;
                        }
                    }
                    if thumb.exists() {
                        d.get_mut("media").unwrap().get_mut(&mid).unwrap()["thumb"] =
                            json!(relative_thumb);
                    }
                }
            }
            if added + restored > 0 {
                self.commit(&d, "Добавлены фотографии и документы из списка")?;
            }
            Ok(
                json!({"added":added,"reused":reused,"restored":restored,"skipped":skipped,"items":items}),
            )
        })();
        if result.is_err() {
            for path in created {
                let _ = fs::remove_file(path);
            }
        }
        result
    }
}
