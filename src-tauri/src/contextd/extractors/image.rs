use super::{Extraction, Extractor};
use crate::contextd::{ContextdError, ContextdResult};
use exif::{In, Reader, Tag, Value};
use serde_json::{json, Map, Value as JsonValue};
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

pub struct ImageExifExtractor;

impl Extractor for ImageExifExtractor {
    fn supports(&self, extension: &str) -> bool {
        matches!(
            extension.to_ascii_lowercase().as_str(),
            "jpg" | "jpeg" | "tif" | "tiff" | "png" | "webp" | "heic" | "heif"
        )
    }

    fn extract(&self, path: &Path) -> ContextdResult<Extraction> {
        let file = File::open(path).map_err(|error| {
            ContextdError::retryable(format!(
                "could not open image for EXIF extraction {}: {error}",
                path.display()
            ))
        })?;
        let mut reader = BufReader::new(file);
        let exif = match Reader::new().read_from_container(&mut reader) {
            Ok(exif) => exif,
            Err(exif::Error::NotFound(_)) => {
                return Ok(Extraction {
                    text: None,
                    title: None,
                    attributes: json!({ "image": {} }),
                });
            }
            Err(error) => {
                return Err(ContextdError::retryable(format!(
                    "could not read image EXIF from {}: {error}",
                    path.display()
                )));
            }
        };

        let mut image = Map::new();
        if let Some(value) = ascii_field(&exif, Tag::DateTimeOriginal) {
            image.insert("dateTimeOriginal".to_string(), json!(value));
        }

        let make = ascii_field(&exif, Tag::Make);
        let model = ascii_field(&exif, Tag::Model);
        if make.is_some() || model.is_some() {
            image.insert(
                "camera".to_string(),
                json!({
                    "make": make,
                    "model": model,
                }),
            );
        }

        let width = uint_field(&exif, Tag::PixelXDimension)
            .or_else(|| uint_field(&exif, Tag::ImageWidth));
        let height = uint_field(&exif, Tag::PixelYDimension)
            .or_else(|| uint_field(&exif, Tag::ImageLength));
        if width.is_some() || height.is_some() {
            image.insert(
                "dimensions".to_string(),
                json!({
                    "width": width,
                    "height": height,
                }),
            );
        }

        if let Some((latitude, longitude)) = gps_coordinates(&exif) {
            image.insert(
                "gps".to_string(),
                json!({
                    "latitude": latitude,
                    "longitude": longitude,
                }),
            );
        }

        Ok(Extraction {
            text: None,
            title: None,
            attributes: json!({ "image": JsonValue::Object(image) }),
        })
    }
}

fn ascii_field(exif: &exif::Exif, tag: Tag) -> Option<String> {
    let field = exif.get_field(tag, In::PRIMARY)?;
    match &field.value {
        Value::Ascii(values) => values
            .first()
            .and_then(|value| std::str::from_utf8(value).ok())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned),
        _ => None,
    }
}

fn uint_field(exif: &exif::Exif, tag: Tag) -> Option<u32> {
    exif.get_field(tag, In::PRIMARY)
        .and_then(|field| field.value.get_uint(0))
}

fn gps_coordinates(exif: &exif::Exif) -> Option<(f64, f64)> {
    let latitude = gps_coordinate(
        exif.get_field(Tag::GPSLatitude, In::PRIMARY)?,
        exif.get_field(Tag::GPSLatitudeRef, In::PRIMARY)?,
    )?;
    let longitude = gps_coordinate(
        exif.get_field(Tag::GPSLongitude, In::PRIMARY)?,
        exif.get_field(Tag::GPSLongitudeRef, In::PRIMARY)?,
    )?;
    Some((latitude, longitude))
}

fn gps_coordinate(value: &exif::Field, reference: &exif::Field) -> Option<f64> {
    let Value::Rational(parts) = &value.value else {
        return None;
    };
    if parts.len() != 3 {
        return None;
    }
    let sign = match ascii_value(&reference.value)?.as_str() {
        "N" | "E" => 1.0,
        "S" | "W" => -1.0,
        _ => return None,
    };
    let decimal = parts[0].to_f64() + parts[1].to_f64() / 60.0 + parts[2].to_f64() / 3600.0;
    if decimal.is_finite() {
        Some(sign * decimal)
    } else {
        None
    }
}

fn ascii_value(value: &Value) -> Option<String> {
    match value {
        Value::Ascii(values) => values
            .first()
            .and_then(|value| std::str::from_utf8(value).ok())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToOwned::to_owned),
        _ => None,
    }
}
