use crate::contextd::{ContextdError, ContextdResult};
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_ulong};
use std::path::Path;

#[link(name = "vision_ocr_bridge", kind = "static")]
extern "C" {
    fn adaptive_vision_ocr_json(
        path: *const c_char,
        max_pages: c_ulong,
        error_out: *mut *mut c_char,
    ) -> *mut c_char;
    fn adaptive_vision_ocr_free(value: *mut c_char);
}

pub fn recognize_json(path: &Path, max_pages: usize) -> ContextdResult<String> {
    let path = path.to_str().ok_or_else(|| {
        ContextdError::new("Vision OCR requires a UTF-8 local file path")
    })?;
    let path = CString::new(path)
        .map_err(|_| ContextdError::new("Vision OCR path contained an interior NUL byte"))?;
    let mut error_ptr: *mut c_char = std::ptr::null_mut();
    let value_ptr = unsafe {
        adaptive_vision_ocr_json(path.as_ptr(), max_pages as c_ulong, &mut error_ptr)
    };
    if value_ptr.is_null() {
        let error = read_and_free(error_ptr)
            .unwrap_or_else(|| "Native Vision OCR failed without details".to_string());
        return Err(ContextdError::retryable(error));
    }
    read_and_free(value_ptr)
        .ok_or_else(|| ContextdError::new("Native Vision OCR returned invalid UTF-8"))
}

fn read_and_free(ptr: *mut c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    let value = unsafe { CStr::from_ptr(ptr).to_string_lossy().to_string() };
    unsafe { adaptive_vision_ocr_free(ptr) };
    Some(value)
}
