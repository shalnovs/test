use family_core::Engine;
use serde_json::{json, Value};
use std::{fs, path::Path};
use tempfile::TempDir;

fn tree(e: &mut Engine) -> String {
    e.call("load", json!({})).unwrap()["tree_id"]
        .as_str()
        .unwrap()
        .into()
}
fn batch(e: &mut Engine, folder: &Path, kind: &str, link: bool) -> Value {
    let mut arg = json!({"tree_id":tree(e),"kind":kind,"path":folder,"recursive":true});
    if link {
        arg["link"] = json!({"path":folder,"recursive":true});
    }
    arg["paths"] = e.call("scan_media_folder", arg.clone()).unwrap()["paths"].clone();
    let mut preview = e.call("preview_media_batch", arg.clone()).unwrap();
    for row in preview["entries"].as_array_mut().unwrap() {
        assert!(row.get("error").is_none(), "{row}");
        row["action"] = json!("add");
    }
    arg["entries"] = preview["entries"].clone();
    arg["archive_hash"] = preview["archive_hash"].clone();
    e.call("import_media_batch", arg).unwrap()
}
fn fixture() -> (TempDir, TempDir, Engine) {
    let a = TempDir::new().unwrap();
    let s = TempDir::new().unwrap();
    let e = Engine::open(a.path()).unwrap();
    (a, s, e)
}
fn image(path: &Path) {
    image::RgbImage::from_pixel(16, 16, image::Rgb([120, 60, 10]))
        .save(path)
        .unwrap();
}
#[test]
fn linked_photo_survives_restart_rescan_relocation_export_and_purge_without_copying() {
    let (a, s, mut e) = fixture();
    fs::create_dir(s.path().join("Лето")).unwrap();
    let p = s.path().join("Лето/кадр.png");
    image(&p);
    let original = fs::read(&p).unwrap();
    let added = batch(&mut e, s.path(), "photo", true);
    let mid = added["items"][0]["id"].as_str().unwrap();
    let folder = &added["folder_id"];
    assert_eq!(added["added"], 1);
    assert_eq!(fs::read_dir(a.path().join("media")).unwrap().count(), 0);
    assert_eq!(fs::read_dir(a.path().join("thumbs")).unwrap().count(), 0);
    drop(e);
    let mut e = Engine::open(a.path()).unwrap();
    let loaded = e.call("load", json!({})).unwrap();
    assert_eq!(loaded["media_folders"][0]["id"], *folder);
    assert_eq!(loaded["data"]["media"][0]["linked_path"], "Лето/кадр.png");
    for (thumb, prefix) in [(true, "data:image/jpeg"), (false, "data:image/png")] {
        assert!(e
            .call("media_data", json!({"id":mid,"thumbnail":thumb}))
            .unwrap()
            .as_str()
            .unwrap()
            .starts_with(prefix));
    }
    assert_eq!(batch(&mut e, s.path(), "photo", true)["added"], 0);
    fs::write(s.path().join("новый.jpg"), b"new photo").unwrap();
    assert_eq!(batch(&mut e, s.path(), "photo", true)["added"], 1);
    let output = TempDir::new().unwrap();
    let export = e
        .call(
            "export_media_folder",
            json!({"tree_id":loaded["tree_id"],"path":output.path(),"ids":[mid]}),
        )
        .unwrap();
    assert_eq!(export["count"], 1);
    let relocated = TempDir::new().unwrap();
    let new = relocated.path().join("Лето/кадр.png");
    fs::create_dir(new.parent().unwrap()).unwrap();
    fs::rename(&p, &new).unwrap();
    assert!(e.call("media_data", json!({"id":mid})).is_err());
    let result = e
        .call(
            "relocate_media_folder",
            json!({"tree_id":loaded["tree_id"],"id":folder,"path":relocated.path()}),
        )
        .unwrap();
    assert_eq!(result["found"], 1);
    assert_eq!(result["missing"], 1);
    assert!(e.call("media_data", json!({"id":mid})).is_ok());
    e.call("trash_items", json!({"kind":"media","ids":[mid]}))
        .unwrap();
    e.call(
        "purge_items",
        json!({"kind":"media","ids":[mid],"confirm_permanent":true}),
    )
    .unwrap();
    assert_eq!(fs::read(new).unwrap(), original);
}
#[test]
fn empty_link_is_saved_and_rescan_picks_up_only_new_files() {
    let (_a, s, mut e) = fixture();
    let first = batch(&mut e, s.path(), "photo", true);
    assert_eq!(first["added"], 0);
    image(&s.path().join("new.png"));
    let second = batch(&mut e, s.path(), "photo", true);
    assert_eq!(second["folder_id"], first["folder_id"]);
    assert_eq!(second["added"], 1);
    assert_eq!(
        e.call("load", json!({})).unwrap()["media_folders"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}
#[test]
fn video_folder_filters_files_and_streaming_is_bound_to_the_active_archive() {
    let (a, s, mut e) = fixture();
    fs::write(s.path().join("family.MP4"), b"local video").unwrap();
    fs::write(s.path().join("folder.txt"), b"doc").unwrap();
    image(&s.path().join("image.png"));
    let added = batch(&mut e, s.path(), "video", false);
    assert_eq!(added["added"], 1);
    let mid = added["items"][0]["id"].as_str().unwrap();
    let tid = tree(&mut e);
    let (file, mime) = e.local_video(&tid, mid).unwrap();
    assert_eq!(mime, "video/mp4");
    assert!(file.starts_with(a.path().canonicalize().unwrap()));
    assert_eq!(fs::read(file).unwrap(), b"local video");
    assert!(e.local_video("another", mid).is_err());
    assert!(e.call("media_data", json!({"id":mid})).is_err());
    let dup = e
        .call(
            "preview_media_batch",
            json!({"tree_id":tid,"kind":"video","paths":[s.path().join("family.MP4")]}),
        )
        .unwrap();
    assert_eq!(dup["entries"][0]["duplicates"][0]["id"], mid);
    let docs = e
        .call(
            "scan_media_folder",
            json!({"tree_id":tid,"kind":"document","path":s.path()}),
        )
        .unwrap();
    assert_eq!(docs["paths"].as_array().unwrap().len(), 2);
    e.call("trash_items", json!({"kind":"media","ids":[mid]}))
        .unwrap();
    assert!(e.local_video(&tid, mid).is_err());
}
#[test]
fn web_video_validates_scheme_deduplicates_and_never_requests_a_file() {
    let (_a, _s, mut e) = fixture();
    for url in [
        "file:///lost.mp4",
        "javascript:alert(1)",
        "data:video/mp4,foo",
        "https://u:p@example.org/",
        "bad",
        "https://",
    ] {
        assert!(
            e.call("add_video_url", json!({"url":url})).is_err(),
            "{url}"
        );
    }
    let response = e
        .call(
            "add_video_url",
            json!({"url":"https://Example.org/Films/2?x=1","title":"Семья"}),
        )
        .unwrap();
    let same = e
        .call(
            "add_video_url",
            json!({"url":"https://example.org/Films/2?x=1"}),
        )
        .unwrap();
    assert_eq!(same["reused"], true);
    assert_eq!(same["id"], response["id"]);
    assert!(e
        .call(
            "export_media",
            json!({"id":response["id"],"path":_s.path().join("bad")})
        )
        .is_err());
    let mid = response["id"].as_str().unwrap();
    let tid = tree(&mut e);
    assert!(e.local_video(&tid, mid).is_err());
    assert_eq!(e.data().unwrap()["media"][mid]["title"], "Семья");
}
#[test]
fn branch_materializes_external_files_without_local_paths_and_transfers_web_links() {
    let (_a, s, mut e) = fixture();
    fs::create_dir(s.path().join("secret-directory")).unwrap();
    image(&s.path().join("secret-directory/photo.png"));
    fs::write(s.path().join("recording.mov"), b"family video").unwrap();
    batch(&mut e, s.path(), "photo", true);
    batch(&mut e, s.path(), "video", true);
    e.call(
        "add_video_url",
        json!({"url":"https://example.org/watch/abc"}),
    )
    .unwrap();
    e.call(
        "save",
        json!({"kind":"people","record":{"id":"p","given_name":"Имя"}}),
    )
    .unwrap();
    let dir = TempDir::new().unwrap();
    let zip = dir.path().join("all.familyzip");
    e.call(
        "export",
        json!({"mode":"all","path":zip,"include_media":true}),
    )
    .unwrap();
    let manifest = Engine::read_package(&zip).unwrap();
    let text = serde_json::to_string(&manifest).unwrap();
    for forbidden in [
        "linked_path",
        "folder_id",
        "_media_folders",
        "secret-directory",
    ] {
        assert!(!text.contains(forbidden));
    }
    let (_a2, _s2, mut other) = fixture();
    other
        .call("import", json!({"path":zip,"decisions":{"p":"__new__"}}))
        .unwrap();
    let data = other.data().unwrap();
    let vids: Vec<_> = data["media"]
        .values()
        .filter(|m| m["kind"] == "video")
        .collect();
    assert_eq!(vids.len(), 2);
    assert!(vids
        .iter()
        .any(|m| m["video_url"] == "https://example.org/watch/abc"));
    let video = vids
        .iter()
        .find(|m| m["mime"] == "video/quicktime")
        .unwrap();
    let tid = tree(&mut other);
    assert_eq!(
        fs::read(
            other
                .local_video(&tid, video["id"].as_str().unwrap())
                .unwrap()
                .0
        )
        .unwrap(),
        b"family video"
    );
    let picture = data["media"]
        .values()
        .find(|m| m["kind"] == "photo")
        .unwrap();
    assert!(other
        .call("media_data", json!({"id":picture["id"]}))
        .is_ok());
}
#[test]
fn changed_file_and_unauthorized_external_source_never_enter_export() {
    let (a, s, mut e) = fixture();
    let photo = s.path().join("photo.jpg");
    fs::write(&photo, b"1234").unwrap();
    let added = batch(&mut e, s.path(), "photo", true);
    let mid = &added["items"][0]["id"];
    fs::write(&photo, b"5678").unwrap();
    assert!(e.call("media_data", json!({"id":mid})).is_err());
    assert!(e
        .call("media_data", json!({"id":mid,"thumbnail":true}))
        .is_err());
    assert!(e
        .call(
            "export",
            json!({"mode":"all","path":a.path().join("unsafe.familyzip")})
        )
        .is_err());
    assert!(!a.path().join("unsafe.familyzip").exists());
    assert!(e
        .call(
            "save",
            json!({"kind":"media","record":{"id":mid,"linked_path":"../outside.jpg"}})
        )
        .is_err());
    let outside = TempDir::new().unwrap();
    let path = outside.path().join("outside.jpg");
    fs::write(&path, b"other").unwrap();
    let tid = tree(&mut e);
    let preview = e
        .call(
            "preview_media_batch",
            json!({"kind":"photo","tree_id":tid,"link":{"path":s.path()},"paths":[path]}),
        )
        .unwrap();
    assert!(preview["entries"][0]["error"].is_string());
}
