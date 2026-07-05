use super::office_common::{
    append_xml_cdata, append_xml_reference, append_xml_text, attr_value,
    collect_text_for_local_element, core_title, is_local_name, open_office_zip, push_nonempty,
    read_zip_entry, xml_error, zip_entry_names_matching,
};
use super::{Extraction, Extractor};
use crate::contextd::ContextdResult;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde_json::json;
use std::path::Path;

pub struct PptxExtractor;

impl Extractor for PptxExtractor {
    fn supports(&self, extension: &str) -> bool {
        extension.eq_ignore_ascii_case("pptx")
    }

    fn extract(&self, path: &Path) -> ContextdResult<Extraction> {
        let mut archive = open_office_zip(path, "PPTX")?;
        let mut slide_names =
            zip_entry_names_matching(&mut archive, "ppt/slides/slide", ".xml", "PPTX")?;
        slide_names.sort_by_key(|name| slide_number(name).unwrap_or(usize::MAX));

        let mut slide_titles = Vec::new();
        let mut text_parts = Vec::new();
        for slide_name in &slide_names {
            let Some(slide_xml) = read_zip_entry(&mut archive, slide_name, "PPTX")? else {
                continue;
            };
            let parsed_slide = parse_slide_xml(&slide_xml)?;
            let slide_index = slide_number(slide_name).unwrap_or(slide_titles.len() + 1);
            let title = parsed_slide
                .title_placeholders
                .first()
                .cloned()
                .or(parsed_slide.first_shape_text);

            if let Some(title) = title {
                slide_titles.push(title.clone());
                text_parts.push(format!("Slide {slide_index}: {title}"));
            } else {
                text_parts.push(format!("Slide {slide_index}:"));
            }

            let notes_name = format!("ppt/notesSlides/notesSlide{slide_index}.xml");
            if let Some(notes_xml) = read_zip_entry(&mut archive, &notes_name, "PPTX")? {
                let notes =
                    collect_text_for_local_element(&notes_xml, b"t", "PPTX")?.join("\n");
                if !notes.trim().is_empty() {
                    text_parts.push(format!("Slide {slide_index} notes:\n{}", notes.trim()));
                }
            }
        }

        let title = match slide_titles.first().cloned() {
            Some(title) => Some(title),
            None => core_title(&mut archive, "PPTX")?,
        };
        let text = text_parts.join("\n");

        Ok(Extraction {
            text: Some(text).filter(|value| !value.trim().is_empty()),
            title,
            attributes: json!({
                "pptx": {
                    "slide_count": slide_names.len(),
                    "slide_titles": slide_titles,
                },
            }),
        })
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct ParsedSlide {
    title_placeholders: Vec<String>,
    first_shape_text: Option<String>,
}

fn parse_slide_xml(xml: &[u8]) -> ContextdResult<ParsedSlide> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut parsed = ParsedSlide::default();
    let mut in_shape = false;
    let mut shape_depth = 0usize;
    let mut shape_is_title = false;
    let mut in_text = false;
    let mut current_shape_text = String::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) if is_local_name(start.name().as_ref(), b"sp") => {
                if in_shape {
                    shape_depth += 1;
                } else {
                    in_shape = true;
                    shape_depth = 1;
                    shape_is_title = false;
                    current_shape_text.clear();
                }
            }
            Ok(Event::Start(start)) if in_shape => {
                shape_depth += 1;
                if is_local_name(start.name().as_ref(), b"ph") {
                    if let Some(value) = attr_value(&start, b"type", "PPTX")? {
                        shape_is_title = is_title_placeholder(&value);
                    }
                } else if is_local_name(start.name().as_ref(), b"t") {
                    in_text = true;
                }
            }
            Ok(Event::Empty(start)) if in_shape && is_local_name(start.name().as_ref(), b"ph") => {
                if let Some(value) = attr_value(&start, b"type", "PPTX")? {
                    shape_is_title = is_title_placeholder(&value);
                }
            }
            Ok(Event::Text(value)) if in_text => {
                append_xml_text(&mut current_shape_text, &value, "PPTX")?
            }
            Ok(Event::CData(value)) if in_text => {
                append_xml_cdata(&mut current_shape_text, &value, "PPTX")?
            }
            Ok(Event::GeneralRef(value)) if in_text => {
                append_xml_reference(&mut current_shape_text, &value, "PPTX")?
            }
            Ok(Event::End(end)) if in_shape && is_local_name(end.name().as_ref(), b"t") => {
                in_text = false;
                shape_depth = shape_depth.saturating_sub(1);
            }
            Ok(Event::End(end)) if in_shape && is_local_name(end.name().as_ref(), b"sp") => {
                if shape_depth <= 1 {
                    let text = current_shape_text.trim().to_string();
                    if !text.is_empty() {
                        if parsed.first_shape_text.is_none() {
                            parsed.first_shape_text = Some(text.clone());
                        }
                        if shape_is_title {
                            push_nonempty(&mut parsed.title_placeholders, &text);
                        }
                    }
                    in_shape = false;
                    shape_depth = 0;
                    shape_is_title = false;
                    in_text = false;
                    current_shape_text.clear();
                } else {
                    shape_depth -= 1;
                }
            }
            Ok(Event::End(_)) if in_shape => {
                shape_depth = shape_depth.saturating_sub(1);
            }
            Ok(Event::Eof) => return Ok(parsed),
            Ok(_) => {}
            Err(error) => return Err(xml_error("PPTX", error)),
        }
        buffer.clear();
    }
}

fn is_title_placeholder(value: &str) -> bool {
    matches!(value, "title" | "ctrTitle" | "subTitle")
}

fn slide_number(name: &str) -> Option<usize> {
    let filename = name.rsplit('/').next()?;
    let number = filename
        .strip_prefix("slide")?
        .strip_suffix(".xml")?;
    number.parse().ok()
}
