use std::path::PathBuf;

pub(crate) const APP_SUPPORT_DIRECTORY_NAME: &str = "Adaptive Surface";

pub(crate) const CONTEXT_CAPSULE_KEYCHAIN_SERVICE: &str =
    "com.adaptivesurface.desktop.context-capsules";

pub(crate) fn application_support_path(file_name: &str) -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Library")
        .join("Application Support")
        .join(APP_SUPPORT_DIRECTORY_NAME)
        .join(file_name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_app_owns_support_and_keychain_namespaces() {
        assert_eq!(APP_SUPPORT_DIRECTORY_NAME, "Adaptive Surface");
        assert_eq!(
            CONTEXT_CAPSULE_KEYCHAIN_SERVICE,
            "com.adaptivesurface.desktop.context-capsules"
        );
    }
}
