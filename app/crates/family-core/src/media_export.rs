use super::*;

fn html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn csv(value: &str) -> String {
    let value = if value.trim_start().starts_with(['=', '+', '-', '@'])
        || value.starts_with(['\t', '\r'])
    {
        format!("'{value}")
    } else {
        value.to_owned()
    };
    format!("\"{}\"", value.replace('"', "\"\""))
}
fn filename(value: &str) -> String {
    let value: String = value
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
    let value: String = value.trim_matches([' ', '.']).chars().take(100).collect();
    if value.is_empty() {
        "Фотография".into()
    } else {
        value
    }
}
fn uri(value: &str) -> String {
    value
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~/".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

impl Engine {
    pub(crate) fn export_media_folder(&self, p: &Value) -> Result<Value> {
        if s(p, "tree_id") != self.meta("tree_id") {
            return Err("Открыт другой архив. Повторите выбор фотографий.".into());
        }
        let ids = p["ids"].as_array().ok_or("Выберите фотографии")?;
        if ids.is_empty() || ids.len() > 20_000 {
            return Err("Выберите от 1 до 20 000 файлов".into());
        }
        let d = maintenance::visible_data(&self.data()?);
        let mut unique = BTreeSet::new();
        let mut media = vec![];
        for mid in ids {
            let mid = mid
                .as_str()
                .ok_or("Некорректный идентификатор фотографии")?;
            if unique.insert(mid) {
                media.push(
                    d["media"]
                        .get(mid)
                        .ok_or("Фотография удалена или не найдена")?,
                );
            }
        }
        let folder = Path::new(s(p, "path"))
            .canonicalize()
            .map_err(|e| format!("Папка недоступна: {e}"))?;
        if !folder.is_dir() {
            return Err("Выберите папку для выгрузки".into());
        }
        let token = id();
        let staging = folder.join(format!(".rodoslovnaya-export-{token}"));
        let destination = folder.join(format!(
            "Родословная — фотографии {} — {}",
            Utc::now().format("%Y-%m-%d %H-%M-%S"),
            &token[..8]
        ));
        if staging.parent() != Some(folder.as_path())
            || destination.parent() != Some(folder.as_path())
        {
            return Err("Недопустимая папка выгрузки".into());
        }
        fs::create_dir(&staging).map_err(|e| e.to_string())?;
        let result = (|| {
            fs::create_dir(staging.join("photos")).map_err(|e| e.to_string())?;
            let mut catalogue = vec![];
            let mut document=String::from("<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'\"><title>Семейные фотографии</title><style>body{font:16px system-ui,sans-serif;color:#243e31;background:#f6f5ef;max-width:1100px;margin:40px auto;padding:0 20px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px}article{padding:16px;background:white;border:1px solid #dce3d8;border-radius:12px;break-inside:avoid}img{width:100%;height:300px;object-fit:contain;background:#eef0e9}h2{font-size:19px;margin:14px 0 8px}p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}small{color:#657564}a{color:#356d4c}.meta{font-size:14px}footer{margin:28px 0;color:#657564}@media print{body{margin:0}main{display:block}article{margin-bottom:20px}img{height:350px}}</style></head><body><h1>Семейные фотографии</h1><p>Оригиналы находятся в папке photos. Нажмите на фотографию, чтобы открыть её целиком.</p><main>");
            let mut sheet=String::from("\u{feff}Файл;Название;Дата фотографии;Место;Люди;Описание;Комментарий;Исходное имя\r\n");
            for (index, m) in media.iter().enumerate() {
                let source = self.safe_file(s(m, "file"))?;
                let extension = source
                    .extension()
                    .and_then(|v| v.to_str())
                    .unwrap_or("bin")
                    .to_lowercase();
                if extension.len() > 12 || !extension.chars().all(|c| c.is_ascii_alphanumeric()) {
                    return Err("Некорректное расширение фотографии".into());
                }
                let label = [s(m, "date"), s(m, "title")]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join(" — ");
                let name = format!("{:05} — {}.{extension}", index + 1, filename(&label));
                let relative = format!("photos/{name}");
                let target = staging.join(&relative);
                let mut input =
                    fs::File::open(&source).map_err(|e| format!("{}: {e}", s(m, "title")))?;
                let mut output = fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(target)
                    .map_err(|e| e.to_string())?;
                let mut hash = Sha256::new();
                let mut buffer = [0u8; 65536];
                loop {
                    let n = input.read(&mut buffer).map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    output.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
                    hash.update(&buffer[..n]);
                }
                output.sync_all().map_err(|e| e.to_string())?;
                drop(output);
                let sha = format!("{:x}", hash.finalize());
                if !s(m, "sha256").is_empty() && sha != s(m, "sha256") {
                    return Err(format!("Контрольная сумма не совпала: {}", s(m, "title")));
                }
                let mut people = vec![];
                let mut names = BTreeSet::new();
                for tag in rows(&d, "tags").filter(|tag| s(tag, "media_id") == s(m, "id")) {
                    let who = d["people"]
                        .get(s(tag, "person_id"))
                        .map(super::name)
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| {
                            if s(tag, "label").is_empty() {
                                "Неизвестный человек".into()
                            } else {
                                s(tag, "label").into()
                            }
                        });
                    names.insert(who.clone());
                    people.push(json!({"name":who,"marked":tag["x"].is_number(),"x":tag["x"],"y":tag["y"],"w":tag["w"],"h":tag["h"],"comment":tag["comment"]}));
                }
                let names = names.into_iter().collect::<Vec<_>>().join(", ");
                let fields = [
                    relative.as_str(),
                    s(m, "title"),
                    s(m, "date"),
                    s(m, "place"),
                    names.as_str(),
                    s(m, "description"),
                    s(m, "comment"),
                    s(m, "filename"),
                ];
                sheet.push_str(&fields.iter().map(|v| csv(v)).collect::<Vec<_>>().join(";"));
                sheet.push_str("\r\n");
                let link = uri(&relative);
                document.push_str("<article>");
                if s(m, "mime").starts_with("image/") {
                    document.push_str(&format!(
                        "<a href=\"{link}\"><img loading=\"lazy\" src=\"{link}\" alt=\"{}\"></a>",
                        html(s(m, "title"))
                    ));
                } else {
                    document.push_str(&format!("<a href=\"{link}\">Открыть документ</a>"));
                }
                document.push_str(&format!("<h2>{}</h2>", html(s(m, "title"))));
                for (label, value) in [
                    ("Дата", s(m, "date")),
                    ("Место", s(m, "place")),
                    ("Кто на фото", names.as_str()),
                    ("Описание", s(m, "description")),
                    ("Комментарий", s(m, "comment")),
                ] {
                    if !value.is_empty() {
                        document.push_str(&format!(
                            "<p class=\"meta\"><b>{label}:</b> {}</p>",
                            html(value)
                        ));
                    }
                }
                document.push_str(&format!(
                    "<small>{}</small></article>",
                    html(s(m, "filename"))
                ));
                let mut item = json!({"file":relative,"sha256":sha,"people":people});
                for field in [
                    "title",
                    "filename",
                    "date",
                    "date_precision",
                    "date_source_text",
                    "place",
                    "latitude",
                    "longitude",
                    "description",
                    "comment",
                    "mime",
                    "kind",
                    "created_at",
                    "imported_at",
                ] {
                    if let Some(v) = m.get(field) {
                        item[field] = v.clone();
                    }
                }
                catalogue.push(item);
            }
            document.push_str("</main><footer>Выгружено из «Родословной». Подписи сохранены отдельно; содержимое оригинальных файлов не изменено.</footer></body></html>");
            fs::write(staging.join("index.html"), document).map_err(|e| e.to_string())?;
            fs::write(staging.join("Подписи.csv"), sheet).map_err(|e| e.to_string())?;
            fs::write(staging.join("metadata.json"),serde_json::to_vec_pretty(&json!({"format":"rodoslovnaya-photos","version":1,"created_at":now(),"items":catalogue})).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
            fs::write(staging.join("Начать здесь.txt"),"Откройте index.html в браузере: фотографии показаны вместе с подписями под ними.\nПапка photos содержит неизменённые оригиналы.\nПодписи.csv можно открыть в Excel. metadata.json содержит подписи и области отметок для обработки другими программами.\nПри передаче сохраняйте всю папку целиком.\n").map_err(|e|e.to_string())?;
            if destination.exists() {
                return Err("Папка выгрузки уже существует. Повторите выгрузку.".into());
            }
            fs::rename(&staging, &destination).map_err(|e| e.to_string())?;
            Ok(
                json!({"path":destination,"count":media.len(),"catalogue":destination.join("index.html")}),
            )
        })();
        if result.is_err()
            && staging.exists()
            && staging
                .canonicalize()
                .is_ok_and(|p| p.parent() == Some(folder.as_path()))
        {
            let _ = fs::remove_dir_all(&staging);
        }
        result
    }
}
