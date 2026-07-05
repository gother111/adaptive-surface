use crate::contextd::{ContextdError, ContextdResult};
use quick_xml::escape::resolve_predefined_entity;
use quick_xml::events::{BytesCData, BytesRef, BytesStart, BytesText, Event};
use quick_xml::Reader;
use std::fs::File;
use std::io::{Read, Seek};
use std::path::Path;
use zip::result::ZipError;
use zip::ZipArchive;

pub const MAX_ZIP_ENTRY_UNCOMPRESSED_SIZE: u64 = 30 * 1024 * 1024;
pub const MAX_ZIP_ENTRIES_SCANNED: usize = 4_096;

pub fn open_office_zip(path: &Path, kind: &str) -> ContextdResult<ZipArchive<File>> {
    let file = File::open(path).map_err(|error| {
        ContextdError::retryable(format!(
            "could not open {kind} archive {}: {error}",
            path.display()
        ))
    })?;
    let mut archive = ZipArchive::new(file).map_err(|error| {
        ContextdError::retryable(format!(
            "could not read {kind} zip archive {}: {error}",
            path.display()
        ))
    })?;
    validate_zip_entries(&mut archive, kind)?;
    Ok(archive)
}

pub fn read_zip_entry<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    name: &str,
    kind: &str,
) -> ContextdResult<Option<Vec<u8>>> {
    let file = match archive.by_name(name) {
        Ok(file) => file,
        Err(ZipError::FileNotFound) => return Ok(None),
        Err(error) => {
            return Err(ContextdError::retryable(format!(
                "could not read {kind} zip entry {name}: {error}"
            )));
        }
    };
    if file.enclosed_name().is_none() {
        return Err(ContextdError::retryable(format!(
            "{kind} zip entry {name} has an unsafe path"
        )));
    }
    let size = file.size();
    if size > MAX_ZIP_ENTRY_UNCOMPRESSED_SIZE {
        return Err(ContextdError::retryable(format!(
            "{kind} zip entry {name} is too large: {size} bytes"
        )));
    }

    let mut bytes = Vec::with_capacity(size as usize);
    let mut limited = file.take(MAX_ZIP_ENTRY_UNCOMPRESSED_SIZE + 1);
    limited.read_to_end(&mut bytes).map_err(|error| {
        ContextdError::retryable(format!("could not decompress {kind} zip entry {name}: {error}"))
    })?;
    if bytes.len() as u64 > MAX_ZIP_ENTRY_UNCOMPRESSED_SIZE {
        return Err(ContextdError::retryable(format!(
            "{kind} zip entry {name} exceeded the read limit"
        )));
    }
    Ok(Some(bytes))
}

pub fn zip_entry_names_matching<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    prefix: &str,
    suffix: &str,
    kind: &str,
) -> ContextdResult<Vec<String>> {
    validate_zip_entry_count(archive.len(), kind)?;

    let mut names = Vec::new();
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|error| {
            ContextdError::retryable(format!(
                "could not inspect {kind} zip entry {index}: {error}"
            ))
        })?;
        if file.enclosed_name().is_none() {
            return Err(ContextdError::retryable(format!(
                "{kind} zip entry {} has an unsafe path",
                file.name()
            )));
        }
        if file.size() > MAX_ZIP_ENTRY_UNCOMPRESSED_SIZE {
            return Err(ContextdError::retryable(format!(
                "{kind} zip entry {} is too large: {} bytes",
                file.name(),
                file.size()
            )));
        }
        let name = file.name();
        if name.starts_with(prefix) && name.ends_with(suffix) {
            names.push(name.to_string());
        }
    }
    Ok(names)
}

pub fn core_title<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    kind: &str,
) -> ContextdResult<Option<String>> {
    let Some(core_xml) = read_zip_entry(archive, "docProps/core.xml", kind)? else {
        return Ok(None);
    };
    first_text_for_local_element(&core_xml, b"title", kind)
}

pub fn first_text_for_local_element(
    xml: &[u8],
    element: &[u8],
    kind: &str,
) -> ContextdResult<Option<String>> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut in_element = false;
    let mut text = String::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) if is_local_name(start.name().as_ref(), element) => {
                in_element = true;
                text.clear();
            }
            Ok(Event::End(end)) if in_element && is_local_name(end.name().as_ref(), element) => {
                let value = text.trim().to_string();
                return Ok((!value.is_empty()).then_some(value));
            }
            Ok(Event::Text(value)) if in_element => append_xml_text(&mut text, &value, kind)?,
            Ok(Event::CData(value)) if in_element => append_xml_cdata(&mut text, &value, kind)?,
            Ok(Event::GeneralRef(value)) if in_element => {
                append_xml_reference(&mut text, &value, kind)?
            }
            Ok(Event::Eof) => return Ok(None),
            Ok(_) => {}
            Err(error) => return Err(xml_error(kind, error)),
        }
        buffer.clear();
    }
}

pub fn collect_text_for_local_element(
    xml: &[u8],
    element: &[u8],
    kind: &str,
) -> ContextdResult<Vec<String>> {
    let mut reader = Reader::from_reader(xml);
    let mut buffer = Vec::new();
    let mut in_element = false;
    let mut current = String::new();
    let mut values = Vec::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(start)) if is_local_name(start.name().as_ref(), element) => {
                in_element = true;
                current.clear();
            }
            Ok(Event::End(end)) if in_element && is_local_name(end.name().as_ref(), element) => {
                push_nonempty(&mut values, current.trim());
                in_element = false;
                current.clear();
            }
            Ok(Event::Text(value)) if in_element => append_xml_text(&mut current, &value, kind)?,
            Ok(Event::CData(value)) if in_element => append_xml_cdata(&mut current, &value, kind)?,
            Ok(Event::GeneralRef(value)) if in_element => {
                append_xml_reference(&mut current, &value, kind)?
            }
            Ok(Event::Eof) => return Ok(values),
            Ok(_) => {}
            Err(error) => return Err(xml_error(kind, error)),
        }
        buffer.clear();
    }
}

pub fn attr_value(
    start: &BytesStart<'_>,
    local: &[u8],
    kind: &str,
) -> ContextdResult<Option<String>> {
    for attribute in start.attributes() {
        let attribute = attribute.map_err(|error| {
            ContextdError::retryable(format!("{kind} XML attribute parse error: {error}"))
        })?;
        if is_local_name(attribute.key.as_ref(), local) {
            let value = attribute
                .decode_and_unescape_value(start.decoder())
                .map_err(|error| {
                    ContextdError::retryable(format!(
                        "{kind} XML attribute decode error: {error}"
                    ))
                })?;
            return Ok(Some(value.into_owned()));
        }
    }
    Ok(None)
}

pub fn is_local_name(name: &[u8], expected: &[u8]) -> bool {
    local_name(name) == expected
}

pub fn append_xml_text(
    output: &mut String,
    text: &BytesText<'_>,
    kind: &str,
) -> ContextdResult<()> {
    let value = text
        .xml10_content()
        .map_err(|error| {
            ContextdError::retryable(format!("{kind} XML text decode error: {error}"))
        })?;
    output.push_str(&value);
    Ok(())
}

pub fn append_xml_cdata(
    output: &mut String,
    text: &BytesCData<'_>,
    kind: &str,
) -> ContextdResult<()> {
    let value = text
        .xml10_content()
        .map_err(|error| {
            ContextdError::retryable(format!("{kind} XML CDATA decode error: {error}"))
        })?;
    output.push_str(&value);
    Ok(())
}

pub fn append_xml_reference(
    output: &mut String,
    reference: &BytesRef<'_>,
    kind: &str,
) -> ContextdResult<()> {
    if let Some(character) = reference
        .resolve_char_ref()
        .map_err(|error| {
            ContextdError::retryable(format!("{kind} XML reference error: {error}"))
        })?
    {
        output.push(character);
        return Ok(());
    }

    let entity = reference
        .decode()
        .map_err(|error| {
            ContextdError::retryable(format!("{kind} XML reference decode error: {error}"))
        })?;
    let Some(value) = resolve_predefined_entity(&entity) else {
        return Err(ContextdError::retryable(format!(
            "{kind} XML contains unsupported entity reference &{entity};"
        )));
    };
    output.push_str(value);
    Ok(())
}

pub fn push_nonempty(values: &mut Vec<String>, value: &str) {
    let trimmed = value.trim();
    if !trimmed.is_empty() {
        values.push(trimmed.to_string());
    }
}

pub fn xml_error(kind: &str, error: quick_xml::Error) -> ContextdError {
    ContextdError::retryable(format!("{kind} XML parse error: {error}"))
}

fn validate_zip_entries<R: Read + Seek>(
    archive: &mut ZipArchive<R>,
    kind: &str,
) -> ContextdResult<()> {
    validate_zip_entry_count(archive.len(), kind)?;
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|error| {
            ContextdError::retryable(format!(
                "could not inspect {kind} zip entry {index}: {error}"
            ))
        })?;
        if file.enclosed_name().is_none() {
            return Err(ContextdError::retryable(format!(
                "{kind} zip entry {} has an unsafe path",
                file.name()
            )));
        }
        if file.size() > MAX_ZIP_ENTRY_UNCOMPRESSED_SIZE {
            return Err(ContextdError::retryable(format!(
                "{kind} zip entry {} is too large: {} bytes",
                file.name(),
                file.size()
            )));
        }
    }
    Ok(())
}

fn validate_zip_entry_count(count: usize, kind: &str) -> ContextdResult<()> {
    if count > MAX_ZIP_ENTRIES_SCANNED {
        return Err(ContextdError::retryable(format!(
            "{kind} zip has too many entries: {count}"
        )));
    }
    Ok(())
}

fn local_name(name: &[u8]) -> &[u8] {
    name.rsplit(|byte| *byte == b':')
        .next()
        .unwrap_or(name)
}
