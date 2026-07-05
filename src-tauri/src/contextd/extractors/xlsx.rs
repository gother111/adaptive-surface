use super::office_common::{
    append_xml_cdata, append_xml_reference, append_xml_text, attr_value, is_local_name,
    open_office_zip, read_zip_entry, xml_error,
};
use super::{Extraction, Extractor};
use crate::contextd::{ContextdError, ContextdResult};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::Path;

pub struct XlsxExtractor;

impl Extractor for XlsxExtractor {
    fn supports(&self, extension: &str) -> bool {
        extension.eq_ignore_ascii_case("xlsx")
    }

    fn extract(&self, path: &Path) -> ContextdResult<Extraction> {
        let mut archive = open_office_zip(path, "XLSX")?;
        let workbook = read_zip_entry(&mut archive, "xl/workbook.xml", "XLSX")?.ok_or_else(|| {
            ContextdError::retryable(format!(
                "XLSX archive {} is missing xl/workbook.xml",
                path.display()
            ))
        })?;
        let sheets = parse_workbook_xml(&workbook)?;
        let relationships =
            match read_zip_entry(&mut archive, "xl/_rels/workbook.xml.rels", "XLSX")? {
                Some(rels) => parse_workbook_relationships(&rels)?,
                None => HashMap::new(),
            };
        let shared_strings =
            match read_zip_entry(&mut archive, "xl/sharedStrings.xml", "XLSX")? {
                Some(shared_strings) => parse_shared_strings(&shared_strings)?,
                None => Vec::new(),
            };

        let mut headers_by_sheet = Map::new();
        let mut text_parts = Vec::new();
        for sheet in &sheets {
            text_parts.push(sheet.name.clone());
        }

        for (index, sheet) in sheets.iter().enumerate() {
            let sheet_path = sheet
                .rel_id
                .as_deref()
                .and_then(|rel_id| relationships.get(rel_id).cloned())
                .unwrap_or_else(|| format!("xl/worksheets/sheet{}.xml", index + 1));
            let headers = match read_zip_entry(&mut archive, &sheet_path, "XLSX")? {
                Some(sheet_xml) => parse_sheet_header_row(&sheet_xml, &shared_strings)?,
                None => Vec::new(),
            };
            if !headers.is_empty() {
                text_parts.push(format!("{} headers: {}", sheet.name, headers.join(", ")));
            }
            headers_by_sheet.insert(sheet.name.clone(), json!(headers));
        }

        let text = text_parts.join("\n");
        Ok(Extraction {
            text: Some(text).filter(|value| !value.trim().is_empty()),
            title: None,
            attributes: json!({
                "xlsx": {
                    "sheet_names": sheets
                        .iter()
                        .map(|sheet| sheet.name.clone())
                        .collect::<Vec<_>>(),
                    "headers_by_sheet": Value::Object(headers_by_sheet),
                },
            }),
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WorkbookSheet {
    name: String,
    rel_id: Option<String>,
}

fn parse_workbook_xml(xml: &[u8]) -> ContextdResult<Vec<WorkbookSheet>> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut sheets = Vec::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) | Ok(Event::Empty(start))
                if is_local_name(start.name().as_ref(), b"sheet") =>
            {
                if let Some(sheet) = workbook_sheet_from_start(&start)? {
                    sheets.push(sheet);
                }
            }
            Ok(Event::Eof) => return Ok(sheets),
            Ok(_) => {}
            Err(error) => return Err(xml_error("XLSX", error)),
        }
        buffer.clear();
    }
}

fn workbook_sheet_from_start(start: &BytesStart<'_>) -> ContextdResult<Option<WorkbookSheet>> {
    let Some(name) = attr_value(start, b"name", "XLSX")? else {
        return Ok(None);
    };
    let rel_id = attr_value(start, b"id", "XLSX")?;
    Ok(Some(WorkbookSheet { name, rel_id }))
}

fn parse_workbook_relationships(xml: &[u8]) -> ContextdResult<HashMap<String, String>> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut relationships = HashMap::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) | Ok(Event::Empty(start))
                if is_local_name(start.name().as_ref(), b"Relationship") =>
            {
                let id = attr_value(&start, b"Id", "XLSX")?;
                let target = attr_value(&start, b"Target", "XLSX")?;
                if let (Some(id), Some(target)) = (id, target) {
                    if let Some(path) = resolve_workbook_target(&target) {
                        relationships.insert(id, path);
                    }
                }
            }
            Ok(Event::Eof) => return Ok(relationships),
            Ok(_) => {}
            Err(error) => return Err(xml_error("XLSX", error)),
        }
        buffer.clear();
    }
}

fn parse_shared_strings(xml: &[u8]) -> ContextdResult<Vec<String>> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut strings = Vec::new();
    let mut in_string = false;
    let mut in_text = false;
    let mut current = String::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) if is_local_name(start.name().as_ref(), b"si") => {
                in_string = true;
                current.clear();
            }
            Ok(Event::Start(start))
                if in_string && is_local_name(start.name().as_ref(), b"t") =>
            {
                in_text = true;
            }
            Ok(Event::Text(value)) if in_text => append_xml_text(&mut current, &value, "XLSX")?,
            Ok(Event::CData(value)) if in_text => append_xml_cdata(&mut current, &value, "XLSX")?,
            Ok(Event::GeneralRef(value)) if in_text => {
                append_xml_reference(&mut current, &value, "XLSX")?
            }
            Ok(Event::End(end)) if in_text && is_local_name(end.name().as_ref(), b"t") => {
                in_text = false;
            }
            Ok(Event::End(end)) if in_string && is_local_name(end.name().as_ref(), b"si") => {
                strings.push(current.trim().to_string());
                current.clear();
                in_string = false;
                in_text = false;
            }
            Ok(Event::Eof) => return Ok(strings),
            Ok(_) => {}
            Err(error) => return Err(xml_error("XLSX", error)),
        }
        buffer.clear();
    }
}

fn parse_sheet_header_row(xml: &[u8], shared_strings: &[String]) -> ContextdResult<Vec<String>> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut headers = Vec::new();
    let mut in_row_one = false;
    let mut in_cell = false;
    let mut in_value = false;
    let mut cell_type = None;
    let mut cell_text = String::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) if is_local_name(start.name().as_ref(), b"row") => {
                in_row_one = attr_value(&start, b"r", "XLSX")?.as_deref() == Some("1");
            }
            Ok(Event::Start(start))
                if in_row_one && is_local_name(start.name().as_ref(), b"c") =>
            {
                in_cell = true;
                in_value = false;
                cell_type = attr_value(&start, b"t", "XLSX")?;
                cell_text.clear();
            }
            Ok(Event::Start(start))
                if in_cell
                    && (is_local_name(start.name().as_ref(), b"v")
                        || is_local_name(start.name().as_ref(), b"t")) =>
            {
                in_value = true;
            }
            Ok(Event::Text(value)) if in_value => {
                append_xml_text(&mut cell_text, &value, "XLSX")?
            }
            Ok(Event::CData(value)) if in_value => {
                append_xml_cdata(&mut cell_text, &value, "XLSX")?
            }
            Ok(Event::GeneralRef(value)) if in_value => {
                append_xml_reference(&mut cell_text, &value, "XLSX")?
            }
            Ok(Event::End(end))
                if in_value
                    && (is_local_name(end.name().as_ref(), b"v")
                        || is_local_name(end.name().as_ref(), b"t")) =>
            {
                in_value = false;
            }
            Ok(Event::End(end)) if in_cell && is_local_name(end.name().as_ref(), b"c") => {
                if let Some(value) =
                    resolve_cell_value(&cell_text, cell_type.as_deref(), shared_strings)
                {
                    headers.push(value);
                }
                in_cell = false;
                in_value = false;
                cell_type = None;
                cell_text.clear();
            }
            Ok(Event::End(end)) if in_row_one && is_local_name(end.name().as_ref(), b"row") => {
                return Ok(headers);
            }
            Ok(Event::Eof) => return Ok(headers),
            Ok(_) => {}
            Err(error) => return Err(xml_error("XLSX", error)),
        }
        buffer.clear();
    }
}

fn resolve_cell_value(
    raw_value: &str,
    cell_type: Option<&str>,
    shared_strings: &[String],
) -> Option<String> {
    let value = match cell_type {
        Some("s") => raw_value
            .trim()
            .parse::<usize>()
            .ok()
            .and_then(|index| shared_strings.get(index))
            .cloned()
            .unwrap_or_default(),
        _ => raw_value.trim().to_string(),
    };
    (!value.is_empty()).then_some(value)
}

fn resolve_workbook_target(target: &str) -> Option<String> {
    let target = target.trim().trim_start_matches('/');
    let path = if target.starts_with("xl/") {
        target.to_string()
    } else {
        format!("xl/{target}")
    };
    let safe = path
        .split('/')
        .all(|part| !part.is_empty() && part != "." && part != "..");
    safe.then_some(path)
}
