use super::{Extraction, Extractor};
use crate::contextd::{ContextdError, ContextdResult};
use serde_json::json;
use std::path::Path;

pub struct PdfExtractor;

impl Extractor for PdfExtractor {
    fn supports(&self, extension: &str) -> bool {
        extension.eq_ignore_ascii_case("pdf")
    }

    fn extract(&self, path: &Path) -> ContextdResult<Extraction> {
        let pages = pdf_extract::extract_text_by_pages(path).map_err(|error| {
            ContextdError::retryable(format!(
                "could not extract PDF text from {}: {error}",
                path.display()
            ))
        })?;
        let page_count = pages.len();
        let text = pages.join("\n");

        Ok(Extraction {
            text: Some(text).filter(|value| !value.trim().is_empty()),
            // pdf-extract exposes text/page extraction but not document metadata title.
            title: None,
            attributes: json!({
                "pdf": {
                    "pageCount": page_count,
                },
            }),
        })
    }
}
