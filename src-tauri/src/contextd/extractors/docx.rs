use super::office_common::{
    append_xml_cdata, append_xml_reference, append_xml_text, attr_value, core_title,
    is_local_name, open_office_zip, push_nonempty, read_zip_entry, xml_error,
};
use super::{Extraction, Extractor};
use crate::contextd::{ContextdError, ContextdResult};
use quick_xml::events::Event;
use quick_xml::Reader;
use serde_json::json;
use std::path::Path;

pub struct DocxExtractor;

impl Extractor for DocxExtractor {
    fn supports(&self, extension: &str) -> bool {
        extension.eq_ignore_ascii_case("docx")
    }

    fn extract(&self, path: &Path) -> ContextdResult<Extraction> {
        let mut archive = open_office_zip(path, "DOCX")?;
        let document =
            read_zip_entry(&mut archive, "word/document.xml", "DOCX")?.ok_or_else(|| {
                ContextdError::retryable(format!(
                    "DOCX archive {} is missing word/document.xml",
                    path.display()
                ))
            })?;
        let parsed = parse_document_xml(&document)?;
        let title = match parsed.first_heading1.clone() {
            Some(title) => Some(title),
            None => core_title(&mut archive, "DOCX")?,
        };
        let text = parsed.paragraphs.join("\n");

        Ok(Extraction {
            text: Some(text).filter(|value| !value.trim().is_empty()),
            title,
            attributes: json!({
                "docx": {
                    "headings": parsed.headings,
                },
            }),
        })
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct DocxDocument {
    paragraphs: Vec<String>,
    headings: Vec<String>,
    first_heading1: Option<String>,
}

fn parse_document_xml(xml: &[u8]) -> ContextdResult<DocxDocument> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut document = DocxDocument::default();
    let mut in_paragraph = false;
    let mut in_text = false;
    let mut paragraph = String::new();
    let mut heading_level = None;

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) if is_local_name(start.name().as_ref(), b"p") => {
                in_paragraph = true;
                paragraph.clear();
                heading_level = None;
            }
            Ok(Event::Start(start))
                if in_paragraph && is_local_name(start.name().as_ref(), b"t") =>
            {
                in_text = true;
            }
            Ok(Event::Start(start))
                if in_paragraph && is_local_name(start.name().as_ref(), b"pStyle") =>
            {
                if let Some(value) = attr_value(&start, b"val", "DOCX")? {
                    heading_level = heading_level_from_style(&value);
                }
            }
            Ok(Event::Empty(start))
                if in_paragraph && is_local_name(start.name().as_ref(), b"pStyle") =>
            {
                if let Some(value) = attr_value(&start, b"val", "DOCX")? {
                    heading_level = heading_level_from_style(&value);
                }
            }
            Ok(Event::Empty(start))
                if in_paragraph && is_local_name(start.name().as_ref(), b"tab") =>
            {
                paragraph.push('\t');
            }
            Ok(Event::Empty(start))
                if in_paragraph && is_local_name(start.name().as_ref(), b"br") =>
            {
                paragraph.push('\n');
            }
            Ok(Event::Text(value)) if in_text => append_xml_text(&mut paragraph, &value, "DOCX")?,
            Ok(Event::CData(value)) if in_text => append_xml_cdata(&mut paragraph, &value, "DOCX")?,
            Ok(Event::GeneralRef(value)) if in_text => {
                append_xml_reference(&mut paragraph, &value, "DOCX")?
            }
            Ok(Event::End(end)) if in_paragraph && is_local_name(end.name().as_ref(), b"t") => {
                in_text = false;
            }
            Ok(Event::End(end)) if in_paragraph && is_local_name(end.name().as_ref(), b"p") => {
                let text = paragraph.trim().to_string();
                if !text.is_empty() {
                    document.paragraphs.push(text.clone());
                    if let Some(level) = heading_level {
                        push_nonempty(&mut document.headings, &text);
                        if level == 1 && document.first_heading1.is_none() {
                            document.first_heading1 = Some(text);
                        }
                    }
                }
                in_paragraph = false;
                in_text = false;
                paragraph.clear();
                heading_level = None;
            }
            Ok(Event::Eof) => return Ok(document),
            Ok(_) => {}
            Err(error) => return Err(xml_error("DOCX", error)),
        }
        buffer.clear();
    }
}

fn heading_level_from_style(style: &str) -> Option<u8> {
    let normalized = style
        .chars()
        .filter(|character| !character.is_whitespace() && *character != '-' && *character != '_')
        .flat_map(char::to_lowercase)
        .collect::<String>();
    match normalized.as_str() {
        "heading1" => Some(1),
        "heading2" => Some(2),
        "heading3" => Some(3),
        "heading4" => Some(4),
        _ => None,
    }
}
