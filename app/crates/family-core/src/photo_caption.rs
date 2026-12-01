use super::Result;
use ab_glyph::{point, Font, FontRef, ScaleFont};
use image::{ImageDecoder, Rgb, RgbImage};
use std::path::Path;

const FONT: &[u8] = include_bytes!("font_assets/NotoSans-Regular.ttf");
pub(crate) const FONT_LICENSE: &str = include_str!("font_assets/OFL.txt");
const MAX_PIXELS: u64 = 80_000_000;

pub(crate) struct CaptionedPhoto {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub photo_width: u32,
    pub photo_height: u32,
    pub left: u32,
}
struct Line {
    text: String,
    size: f32,
    baseline: f32,
}

fn text_width(font: &FontRef<'_>, text: &str, size: f32) -> f32 {
    let scaled = font.as_scaled(size);
    let mut width = 0.0;
    let mut previous = None;
    for c in text.chars() {
        let g = font.glyph_id(c);
        if let Some(p) = previous {
            width += scaled.kern(p, g);
        }
        width += scaled.h_advance(g);
        previous = Some(g);
    }
    width
}
fn wrap(font: &FontRef<'_>, text: &str, size: f32, width: f32) -> Vec<String> {
    let mut lines = Vec::new();
    for paragraph in text.split('\n') {
        let mut current = String::new();
        for word in paragraph.split_whitespace() {
            let word: String = word.chars().filter(|c| !c.is_control()).collect();
            if word.is_empty() {
                continue;
            }
            let candidate = if current.is_empty() {
                word.clone()
            } else {
                format!("{current} {word}")
            };
            if text_width(font, &candidate, size) <= width {
                current = candidate;
                continue;
            }
            if !current.is_empty() {
                lines.push(std::mem::take(&mut current));
            }
            // Split very long names/URLs by characters instead of cutting the caption off.
            for c in word.chars() {
                let candidate = format!("{current}{c}");
                if !current.is_empty() && text_width(font, &candidate, size) > width {
                    lines.push(std::mem::take(&mut current));
                }
                current.push(c);
            }
        }
        lines.push(current);
    }
    lines
}
fn compose(
    picture: image::DynamicImage,
    paragraphs: &[String],
) -> Result<(RgbImage, u32, u32, u32)> {
    let font = FontRef::try_from_slice(FONT).map_err(|_| "Не удалось загрузить шрифт подписей")?;
    if paragraphs.iter().map(|p| p.chars().count()).sum::<usize>() > 40_000 {
        return Err(
            "Подпись слишком длинная. Сократите описание или выберите выгрузку оригиналов.".into(),
        );
    }
    let photo_width = picture.width();
    let photo_height = picture.height();
    let width = photo_width.max(640);
    let left = (width - photo_width) / 2;
    let body = (width as f32 / 38.0).max(22.0);
    let padding = body.ceil() as u32;
    let text_area = width as f32 - 2.0 * padding as f32;
    let mut lines = vec![];
    let mut y = photo_height as f32 + padding as f32;
    for (index, paragraph) in paragraphs.iter().enumerate() {
        if paragraph.trim().is_empty() {
            continue;
        }
        let size = if index == 0 { body * 1.2 } else { body };
        let scaled = font.as_scaled(size);
        for text in wrap(&font, paragraph, size, text_area) {
            lines.push(Line {
                text,
                size,
                baseline: y + scaled.ascent(),
            });
            y += scaled.height() + scaled.line_gap().max(0.0) + size * 0.25;
        }
        y += body * 0.35;
    }
    let height = (y + padding as f32).ceil() as u32;
    if height > 60_000 || width as u64 * height as u64 > MAX_PIXELS {
        return Err("Фотография с подписью получилась слишком большой. Сократите описание или выберите выгрузку оригиналов.".into());
    }
    let mut canvas = RgbImage::from_pixel(width, height, Rgb([255, 255, 255]));
    let picture = picture.into_rgba8();
    for (x, y, pixel) in picture.enumerate_pixels() {
        let alpha = pixel[3] as u32;
        canvas.put_pixel(
            x + left,
            y,
            Rgb(std::array::from_fn(|i| {
                ((pixel[i] as u32 * alpha + 255 * (255 - alpha) + 127) / 255) as u8
            })),
        );
    }
    drop(picture);
    for y in photo_height..height {
        for x in 0..width {
            canvas.put_pixel(x, y, Rgb([250, 249, 245]));
        }
    }
    for x in 0..width {
        canvas.put_pixel(x, photo_height, Rgb([210, 220, 205]));
    }
    for line in lines {
        let scaled = font.as_scaled(line.size);
        let mut x = padding as f32;
        let mut previous = None;
        for c in line.text.chars() {
            let gid = font.glyph_id(c);
            if let Some(p) = previous {
                x += scaled.kern(p, gid);
            }
            let glyph = gid.with_scale_and_position(line.size, point(x, line.baseline));
            if let Some(outline) = font.outline_glyph(glyph) {
                let bounds = outline.px_bounds();
                outline.draw(|dx, dy, coverage| {
                    let px = bounds.min.x as i32 + dx as i32;
                    let py = bounds.min.y as i32 + dy as i32;
                    if px >= 0
                        && py >= photo_height as i32
                        && (px as u32) < width
                        && (py as u32) < height
                    {
                        let target = canvas.get_pixel_mut(px as u32, py as u32);
                        for (channel, ink) in [36.0, 62.0, 49.0].iter().enumerate() {
                            target[channel] = (target[channel] as f32 * (1.0 - coverage)
                                + ink * coverage)
                                .round() as u8;
                        }
                    }
                });
            }
            x += scaled.h_advance(gid);
            previous = Some(gid);
        }
    }
    Ok((canvas, photo_width, photo_height, left))
}
pub(crate) fn render(source: &Path, paragraphs: &[String]) -> Result<CaptionedPhoto> {
    let mut reader = image::ImageReader::open(source)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(30_000);
    limits.max_image_height = Some(30_000);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| {
        "Не удалось прочитать формат изображения. Для этого файла выберите выгрузку оригиналов."
            .to_string()
    })?;
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut picture=image::DynamicImage::from_decoder(decoder).map_err(|_|"Изображение повреждено, слишком велико или его формат не поддерживается. Можно выгрузить оригинал.".to_string())?;
    picture.apply_orientation(orientation);
    let (canvas, photo_width, photo_height, left) = compose(picture, paragraphs)?;
    let mut bytes = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 95)
        .encode_image(&canvas)
        .map_err(|e| e.to_string())?;
    Ok(CaptionedPhoto {
        bytes,
        width: canvas.width(),
        height: canvas.height(),
        photo_width,
        photo_height,
        left,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cyrillic_and_long_words_wrap_without_dropping_characters() {
        let font = FontRef::try_from_slice(FONT).unwrap();
        for c in "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя—«»".chars()
        {
            assert_ne!(font.glyph_id(c).0, 0);
        }
        let text = "Семейная встреча\nОченьДлиннаяФамилияБезПробеловКоторуюНельзяОбрезать";
        let lines = wrap(&font, text, 24.0, 160.0);
        assert!(lines
            .iter()
            .all(|line| text_width(&font, line, 24.0) <= 160.01));
        assert_eq!(
            lines
                .concat()
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect::<String>(),
            text.chars()
                .filter(|c| !c.is_whitespace())
                .collect::<String>()
        );
    }
    #[test]
    fn caption_is_rasterized_below_photo_and_preserves_photo_pixels() {
        let original =
            image::DynamicImage::ImageRgb8(RgbImage::from_pixel(800, 400, Rgb([180, 50, 25])));
        let (canvas, w, h, left) = compose(
            original,
            &[
                "Семейная встреча".into(),
                "Дата: 12.05.1960".into(),
                "Кто на фото: Тестовая Анна".into(),
            ],
        )
        .unwrap();
        assert_eq!((w, h, left), (800, 400, 0));
        assert!(canvas.height() > 450);
        assert!(canvas
            .enumerate_pixels()
            .filter(|(_, y, _)| *y < 400)
            .all(|(_, _, p)| p.0 == [180, 50, 25]));
        assert!(
            canvas
                .enumerate_pixels()
                .filter(|(_, y, p)| *y > 410 && p[0] < 100)
                .count()
                > 100
        );
    }
    #[test]
    fn small_transparent_photo_is_centered_without_upscaling_and_text_is_not_truncated() {
        let original = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            20,
            30,
            image::Rgba([0, 0, 0, 0]),
        ));
        let (canvas, w, h, left) = compose(original, &["Маленькое фото".into()]).unwrap();
        assert_eq!((w, h, left), (20, 30, 310));
        assert_eq!(canvas.width(), 640);
        assert_eq!(canvas.get_pixel(310, 0).0, [255, 255, 255]);
        assert!(
            compose(image::DynamicImage::new_rgb8(10, 10), &["я".repeat(40_001)])
                .unwrap_err()
                .contains("слишком длинная")
        );
    }
    #[test]
    fn jpeg_orientation_is_applied_before_adding_the_caption_band() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("portrait.jpg");
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new(&mut jpeg)
            .encode_image(&RgbImage::new(80, 40))
            .unwrap();
        let exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        let mut rotated = vec![0xff, 0xd8, 0xff, 0xe1];
        rotated.extend_from_slice(&((exif.len() + 2) as u16).to_be_bytes());
        rotated.extend_from_slice(exif);
        rotated.extend_from_slice(&jpeg[2..]);
        std::fs::write(&path, rotated).unwrap();
        let result = render(&path, &["Портрет".into()]).unwrap();
        assert_eq!((result.photo_width, result.photo_height), (40, 80));
        let decoded = image::load_from_memory(&result.bytes).unwrap();
        assert_eq!(decoded.height(), result.height);
        assert!(result.height > 80);
    }
}
