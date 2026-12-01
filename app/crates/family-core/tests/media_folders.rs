use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use family_core::Engine;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tempfile::TempDir;

fn setup() -> (TempDir, TempDir, Engine, String) {
    let archive = TempDir::new().unwrap();
    let source = TempDir::new().unwrap();
    let mut e = Engine::open(archive.path()).unwrap();
    let tree = e.call("load", json!({})).unwrap()["tree_id"]
        .as_str()
        .unwrap()
        .to_owned();
    (archive, source, e, tree)
}
fn file(root: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let p = root.join(name);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(&p, bytes).unwrap();
    p
}
fn preview(e: &mut Engine, tree: &str, paths: Vec<PathBuf>) -> Value {
    e.call(
        "preview_media_batch",
        json!({"tree_id":tree,"paths":paths,"kind":"photo"}),
    )
    .unwrap()
}
fn apply(
    e: &mut Engine,
    tree: &str,
    preview: &Value,
    actions: Vec<Value>,
) -> Result<Value, String> {
    let mut rows = preview["entries"].as_array().unwrap().clone();
    for (row, choice) in rows.iter_mut().zip(actions) {
        for (k, v) in choice.as_object().unwrap() {
            row[k] = v.clone();
        }
    }
    e.call("import_media_batch",json!({"tree_id":tree,"archive_hash":preview["archive_hash"],"kind":"photo","entries":rows}))
}
fn existing(e: &mut Engine, raw: &[u8], filename: &str) -> String {
    e.call("add_media",json!({"base64":B64.encode(raw),"filename":filename,"title":filename,"mime":"image/jpeg","kind":"photo"})).unwrap()["id"].as_str().unwrap().to_owned()
}
fn save(e: &mut Engine, kind: &str, record: Value) {
    e.call("save", json!({"kind":kind,"record":record}))
        .unwrap();
}

#[test]
fn folder_scope_is_explicit_filters_photos_and_never_changes_archive() {
    let (_a, s, mut e, tree) = setup();
    file(s.path(), "top.JPG", b"photo");
    file(s.path(), "nested/deeper/child.png", b"child");
    file(s.path(), "notes.txt", b"text");
    let before = e.call("load", json!({})).unwrap();
    for (recursive, count) in [(false, 1), (true, 2)] {
        let found = e
            .call(
                "scan_media_folder",
                json!({"tree_id":tree,"path":s.path(),"recursive":recursive,"kind":"photo"}),
            )
            .unwrap();
        assert_eq!(found["paths"].as_array().unwrap().len(), count);
        assert_eq!(found["warnings"], json!([]));
    }
    assert!(e
        .call(
            "scan_media_folder",
            json!({"tree_id":"wrong","path":s.path(),"kind":"photo"})
        )
        .is_err());
    assert_eq!(before, e.call("load", json!({})).unwrap());
}

#[cfg(unix)]
#[test]
fn recursive_scan_skips_links_to_other_folders_and_cycles() {
    let (_a, s, mut e, tree) = setup();
    let outside = TempDir::new().unwrap();
    file(s.path(), "keep.jpg", b"keep");
    file(outside.path(), "private.jpg", b"outside");
    std::os::unix::fs::symlink(outside.path(), s.path().join("external")).unwrap();
    std::os::unix::fs::symlink(s.path(), s.path().join("cycle")).unwrap();
    let scan = e
        .call(
            "scan_media_folder",
            json!({"tree_id":tree,"path":s.path(),"recursive":true,"kind":"photo"}),
        )
        .unwrap();
    assert_eq!(scan["paths"].as_array().unwrap().len(), 1);
    assert_eq!(scan["warnings"].as_array().unwrap().len(), 2);
}

#[test]
fn mixed_batch_decisions_preserve_tags_and_commit_as_one_undoable_action() {
    let (_a, s, mut e, tree) = setup();
    let keep = existing(&mut e, b"keep", "keep.jpg");
    let trash = existing(&mut e, b"trash", "trash.jpg");
    save(&mut e, "people", json!({"id":"p","given_name":"Анна"}));
    save(
        &mut e,
        "tags",
        json!({"id":"tag","media_id":keep,"person_id":"p","x":0.1,"y":0.1,"w":0.2,"h":0.2}),
    );
    e.call("trash_items", json!({"kind":"media","ids":[trash]}))
        .unwrap();
    let before = e.call("load", json!({})).unwrap();
    let data = e.data().unwrap();
    let paths = [
        ("new.jpg", b"new".as_slice()),
        ("renamed.jpg", b"keep"),
        ("restore.jpg", b"trash"),
        ("copy.jpg", b"new"),
        ("skip.jpg", b"keep"),
    ]
    .into_iter()
    .map(|(n, b)| file(s.path(), n, b))
    .collect();
    let p = preview(&mut e, &tree, paths);
    assert_eq!(p["entries"][1]["duplicates"][0]["marked_count"], 1);
    assert_eq!(p["entries"][3]["duplicate_of"], "0");
    assert_eq!(before, e.call("load", json!({})).unwrap());
    let result = apply(
        &mut e,
        &tree,
        &p,
        vec![
            json!({"action":"add"}),
            json!({"action":"use","duplicate_id":keep}),
            json!({"action":"restore","duplicate_id":trash}),
            json!({"action":"copy"}),
            json!({"action":"skip"}),
        ],
    )
    .unwrap();
    assert_eq!(result["added"], 2);
    assert_eq!(result["reused"], 1);
    assert_eq!(result["restored"], 1);
    assert_eq!(result["skipped"], 1);
    let after = e.call("load", json!({})).unwrap();
    assert_eq!(
        after["history"].as_array().unwrap().len(),
        before["history"].as_array().unwrap().len() + 1
    );
    assert_eq!(e.data().unwrap()["tags"], data["tags"]);
    assert!(
        e.data().unwrap()["media"][result["items"][0]["id"].as_str().unwrap()]["imported_at"]
            .is_string()
    );
    e.call("undo", json!({"id":after["history"][0]["id"]}))
        .unwrap();
    assert_eq!(e.data().unwrap(), data);
}

#[test]
fn changed_files_or_archive_abort_before_any_file_is_written() {
    let (a, s, mut e, tree) = setup();
    let first = file(s.path(), "a.jpg", b"first");
    let second = file(s.path(), "b.jpg", b"second");
    let p = preview(&mut e, &tree, vec![first.clone(), second.clone()]);
    let before = e.data().unwrap();
    fs::write(&second, b"changed").unwrap();
    assert!(apply(
        &mut e,
        &tree,
        &p,
        vec![json!({"action":"add"}), json!({"action":"add"})]
    )
    .unwrap_err()
    .contains("изменился"));
    assert_eq!(e.data().unwrap(), before);
    assert_eq!(fs::read_dir(a.path().join("media")).unwrap().count(), 0);
    let p = preview(&mut e, &tree, vec![first]);
    save(&mut e, "people", json!({"id":"p","given_name":"Анна"}));
    assert!(apply(&mut e, &tree, &p, vec![json!({"action":"add"})])
        .unwrap_err()
        .contains("Архив изменился"));
    assert_eq!(fs::read_dir(a.path().join("media")).unwrap().count(), 0);
}

#[test]
fn missing_duplicate_decisions_and_wrong_targets_never_import() {
    let (_a, s, mut e, tree) = setup();
    let id = existing(&mut e, b"duplicate", "a.jpg");
    let p = preview(
        &mut e,
        &tree,
        vec![file(s.path(), "same.jpg", b"duplicate")],
    );
    let before = e.call("load", json!({})).unwrap();
    for choice in [
        json!({}),
        json!({"action":"add"}),
        json!({"action":"use","duplicate_id":"wrong"}),
    ] {
        assert!(apply(&mut e, &tree, &p, vec![choice]).is_err());
    }
    assert_eq!(before, e.call("load", json!({})).unwrap());
    assert_eq!(
        apply(
            &mut e,
            &tree,
            &p,
            vec![json!({"action":"use","duplicate_id":id})]
        )
        .unwrap()["reused"],
        1
    );
    assert_eq!(before, e.call("load", json!({})).unwrap());
}

#[test]
fn failed_copy_rolls_back_new_files_without_touching_existing_bytes() {
    let (a, s, mut e, tree) = setup();
    let p = preview(
        &mut e,
        &tree,
        vec![
            file(s.path(), "a.jpg", b"first"),
            file(s.path(), "b.jpg", b"second"),
        ],
    );
    let corrupt = a.path().join(format!(
        "media/{}.jpg",
        p["entries"][1]["sha256"].as_str().unwrap()
    ));
    fs::write(&corrupt, b"existing bytes").unwrap();
    let before = e.data().unwrap();
    assert!(apply(
        &mut e,
        &tree,
        &p,
        vec![json!({"action":"add"}), json!({"action":"add"})]
    )
    .is_err());
    assert_eq!(before, e.data().unwrap());
    assert_eq!(fs::read(&corrupt).unwrap(), b"existing bytes");
    assert_eq!(fs::read_dir(a.path().join("media")).unwrap().count(), 1);
}

#[test]
fn new_photographs_get_small_thumbnails_and_keep_original_bytes() {
    let (a, s, mut e, tree) = setup();
    let path = s.path().join("landscape.png");
    image::RgbImage::new(1200, 800).save(&path).unwrap();
    let bytes = fs::read(&path).unwrap();
    let p = preview(&mut e, &tree, vec![path]);
    let result = apply(&mut e, &tree, &p, vec![json!({"action":"add"})]).unwrap();
    let d = e.data().unwrap();
    let m = &d["media"][result["items"][0]["id"].as_str().unwrap()];
    assert_eq!(
        fs::read(a.path().join(m["file"].as_str().unwrap())).unwrap(),
        bytes
    );
    let small = image::open(a.path().join(m["thumb"].as_str().unwrap())).unwrap();
    assert_eq!(small.width(), 640);
    assert!(small.height() <= 640);
}

#[test]
fn export_keeps_originals_and_caption_metadata_with_safe_unique_filenames() {
    let (_a, _s, mut e, tree) = setup();
    let out = TempDir::new().unwrap();
    let a = existing(&mut e, b"first original", "original1.jpg");
    let b = existing(&mut e, b"second original", "original2.jpg");
    save(
        &mut e,
        "people",
        json!({"id":"p","given_name":"Анна","surname":"Тестовая"}),
    );
    save(
        &mut e,
        "tags",
        json!({"id":"tag","media_id":a,"person_id":"p","x":0.1,"y":0.2,"w":0.2,"h":0.3,"comment":"Слева"}),
    );
    for mid in [&a, &b] {
        save(
            &mut e,
            "media",
            json!({"id":mid,"title":"=1+1 <script>alert(1)</script> / семейное","date":"1950-05-02","date_precision":"day","place":"село Тестовое","description":"Строка 1\nСтрока 2","comment":"На память","latitude":55.0,"longitude":37.0}),
        );
    }
    let before = e.call("load", json!({})).unwrap();
    let result = e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[a,b,a],"mode":"originals"}),
        )
        .unwrap();
    assert_eq!(result["count"], 2);
    let folder = Path::new(result["path"].as_str().unwrap());
    let meta: Value =
        serde_json::from_slice(&fs::read(folder.join("metadata.json")).unwrap()).unwrap();
    assert_ne!(meta["items"][0]["file"], meta["items"][1]["file"]);
    assert_eq!(
        fs::read(folder.join(meta["items"][0]["file"].as_str().unwrap())).unwrap(),
        b"first original"
    );
    assert_eq!(meta["items"][0]["people"][0]["name"], "Тестовая Анна");
    assert_eq!(meta["items"][0]["people"][0]["x"], 0.1);
    assert_eq!(meta["items"][0]["latitude"], 55.0);
    let html = fs::read_to_string(folder.join("index.html")).unwrap();
    assert!(!html.contains("<script>"));
    assert!(html.contains("&lt;script&gt;"));
    assert!(html.contains("Тестовая Анна"));
    assert!(html.find("<img").unwrap() < html.find("<h2>").unwrap());
    assert!(html.contains("%D0%"));
    let csv = fs::read_to_string(folder.join("Подписи.csv")).unwrap();
    assert!(csv.starts_with('\u{feff}'));
    assert!(csv.contains("\"'=1+1"));
    assert_eq!(before, e.call("load", json!({})).unwrap());
    let again = e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[b],"mode":"originals"}),
        )
        .unwrap();
    assert_ne!(result["path"], again["path"]);
    assert!(folder.join("index.html").exists());
}

#[test]
fn failed_export_leaves_no_partial_gallery_and_preserves_destination_files() {
    let (a, _s, mut e, tree) = setup();
    let out = TempDir::new().unwrap();
    file(out.path(), "keep.txt", b"keep");
    let good = existing(&mut e, b"good", "good.jpg");
    let bad = existing(&mut e, b"bad", "bad.jpg");
    let data = e.data().unwrap();
    fs::write(
        a.path().join(data["media"][&bad]["file"].as_str().unwrap()),
        b"corruption",
    )
    .unwrap();
    assert!(e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[good,bad],"mode":"originals"})
        )
        .is_err());
    assert_eq!(fs::read_dir(out.path()).unwrap().count(), 1);
    assert_eq!(fs::read(out.path().join("keep.txt")).unwrap(), b"keep");
    e.call("trash_items", json!({"kind":"media","ids":[good]}))
        .unwrap();
    assert!(e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[good],"mode":"originals"})
        )
        .is_err());
    assert_eq!(fs::read_dir(out.path()).unwrap().count(), 1);
}

#[test]
fn default_export_bakes_cyrillic_captions_into_jpeg_copies_without_modifying_the_archive() {
    let (a, s, mut e, tree) = setup();
    let out = TempDir::new().unwrap();
    let path = s.path().join("family.png");
    image::RgbImage::from_pixel(200, 120, image::Rgb([180, 50, 25]))
        .save(&path)
        .unwrap();
    let original = fs::read(&path).unwrap();
    let mid = existing(&mut e, &original, "family.png");
    save(
        &mut e,
        "people",
        json!({"id":"p","surname":"Тестовая","given_name":"Анна"}),
    );
    save(
        &mut e,
        "media",
        json!({"id":mid,"mime":"image/png","title":"Семейная встреча","date":"1960-05-12","place":"село Тестовое","description":"Встреча после школы","comment":"На память"}),
    );
    save(
        &mut e,
        "tags",
        json!({"id":"tag","media_id":mid,"person_id":"p","x":0.1,"y":0.2,"w":0.2,"h":0.3}),
    );
    let before = e.call("load", json!({})).unwrap();
    let data = e.data().unwrap();
    let result = e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[mid]}),
        )
        .unwrap();
    assert_eq!(result["mode"], "captioned");
    let folder = Path::new(result["path"].as_str().unwrap());
    let meta: Value =
        serde_json::from_slice(&fs::read(folder.join("metadata.json")).unwrap()).unwrap();
    let item = &meta["items"][0];
    assert!(item["file"]
        .as_str()
        .unwrap()
        .ends_with(" — с подписью.jpg"));
    let jpeg = fs::read(folder.join(item["file"].as_str().unwrap())).unwrap();
    assert_eq!(&jpeg[..2], b"\xff\xd8");
    let decoded = image::load_from_memory(&jpeg).unwrap().to_rgb8();
    assert_eq!(decoded.width(), 640);
    assert!(decoded.height() > 200);
    assert!(
        decoded
            .enumerate_pixels()
            .filter(|(_, y, p)| *y > 130 && p[0] < 100)
            .count()
            > 100
    );
    for value in [
        "Семейная встреча",
        "1960-05-12",
        "село Тестовое",
        "Тестовая Анна",
        "Встреча после школы",
        "На память",
    ] {
        assert!(item["caption"]["lines"]
            .as_array()
            .unwrap()
            .iter()
            .any(|line| line.as_str().unwrap().contains(value)));
    }
    assert_eq!(item["source_sha256"], data["media"][&mid]["sha256"]);
    assert_ne!(item["sha256"], item["source_sha256"]);
    assert_eq!(item["source_mime"], "image/png");
    assert_eq!(item["mime"], "image/jpeg");
    assert_eq!(item["people"][0]["source_rect"]["y"], 0.2);
    let expected = 0.2 * 120.0 / decoded.height() as f64;
    assert!((item["people"][0]["y"].as_f64().unwrap() - expected).abs() < 1e-10);
    assert_eq!(fs::read_dir(folder.join("photos")).unwrap().count(), 1);
    assert!(fs::read_to_string(folder.join("Начать здесь.txt"))
        .unwrap()
        .contains("отправлять эти фотографии отдельно"));
    assert_eq!(
        fs::read(a.path().join(data["media"][&mid]["file"].as_str().unwrap())).unwrap(),
        original
    );
    assert_eq!(e.call("load", json!({})).unwrap(), before);
}

#[test]
fn unsupported_caption_format_aborts_the_whole_export_and_leaves_originals_available() {
    let (_a, s, mut e, tree) = setup();
    let out = TempDir::new().unwrap();
    let path = s.path().join("good.png");
    image::RgbImage::new(50, 50).save(&path).unwrap();
    let good = existing(&mut e, &fs::read(&path).unwrap(), "good.png");
    let bad = existing(&mut e, b"unsupported image", "unsupported.heic");
    let before = e.call("load", json!({})).unwrap();
    let err = e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[good,bad]}),
        )
        .unwrap_err();
    assert!(err.contains("unsupported.heic"));
    assert_eq!(fs::read_dir(out.path()).unwrap().count(), 0);
    assert_eq!(e.call("load", json!({})).unwrap(), before);
    let copied = e
        .call(
            "export_media_folder",
            json!({"tree_id":tree,"path":out.path(),"ids":[bad],"mode":"originals"}),
        )
        .unwrap();
    assert_eq!(copied["count"], 1);
}
