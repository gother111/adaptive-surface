use super::audit_log::{self, AuditEventInput};
use super::source_registry::{self, SourceInput};
use super::ContextdResult;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct DetectionPathRoot {
    pub path: PathBuf,
    pub root_uri: String,
}

impl DetectionPathRoot {
    pub fn new(path: impl Into<PathBuf>, root_uri: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            root_uri: root_uri.into(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct SourceDetectionScanRoots {
    pub application_roots: Vec<PathBuf>,
    pub work_roots: Vec<DetectionPathRoot>,
    pub icloud_drive_root: Option<DetectionPathRoot>,
    pub cloud_storage_root: Option<DetectionPathRoot>,
    pub legacy_dropbox_root: Option<DetectionPathRoot>,
    pub include_system_sources: bool,
}

impl SourceDetectionScanRoots {
    pub fn defaults() -> Self {
        let home = home_dir();
        Self {
            application_roots: vec![
                PathBuf::from("/Applications"),
                home.join("Applications"),
                PathBuf::from("/System/Applications"),
            ],
            work_roots: vec![
                DetectionPathRoot::new(home.join("Desktop"), "~/Desktop"),
                DetectionPathRoot::new(home.join("Documents"), "~/Documents"),
                DetectionPathRoot::new(home.join("Downloads"), "~/Downloads"),
            ],
            icloud_drive_root: Some(DetectionPathRoot::new(
                home.join("Library")
                    .join("Mobile Documents")
                    .join("com~apple~CloudDocs"),
                "~/Library/Mobile Documents/com~apple~CloudDocs",
            )),
            cloud_storage_root: Some(DetectionPathRoot::new(
                home.join("Library").join("CloudStorage"),
                "~/Library/CloudStorage",
            )),
            legacy_dropbox_root: Some(DetectionPathRoot::new(home.join("Dropbox"), "~/Dropbox")),
            include_system_sources: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectionRunSummary {
    pub detected_source_count: usize,
    pub counts_by_kind: BTreeMap<String, usize>,
}

#[derive(Clone, Copy)]
struct ConnectorRecipeSpec {
    adapter: &'static str,
    kind: &'static str,
    recommended_pack: &'static str,
    recommended_connector: &'static str,
}

#[derive(Clone, Copy)]
struct AppSpec {
    label: &'static str,
    bundle_id: &'static str,
    bundle_names: &'static [&'static str],
    recipe: ConnectorRecipeSpec,
}

pub fn detect_all(connection: &Connection) -> ContextdResult<DetectionRunSummary> {
    let roots = SourceDetectionScanRoots::defaults();
    detect_all_with_roots(connection, &roots)
}

pub fn detect_all_with_roots(
    connection: &Connection,
    roots: &SourceDetectionScanRoots,
) -> ContextdResult<DetectionRunSummary> {
    let sources = detected_sources(roots);
    let mut counts_by_kind = BTreeMap::new();

    for source in sources {
        *counts_by_kind.entry(source.kind.clone()).or_insert(0) += 1;
        source_registry::upsert_source(connection, source)?;
    }

    let summary = DetectionRunSummary {
        detected_source_count: counts_by_kind.values().sum(),
        counts_by_kind,
    };
    audit_log::append(
        connection,
        AuditEventInput {
            actor: "contextd".to_string(),
            action: "source.detect".to_string(),
            object_id: None,
            source_id: None,
            details: json!(summary.counts_by_kind.clone()),
        },
    )?;

    Ok(summary)
}

fn detected_sources(roots: &SourceDetectionScanRoots) -> Vec<SourceInput> {
    let mut sources = Vec::new();
    detect_apps(roots, &mut sources);
    detect_work_roots(roots, &mut sources);
    detect_cloud_roots(roots, &mut sources);
    if roots.include_system_sources {
        detect_system_sources(&mut sources);
    }
    sources
}

fn detect_apps(roots: &SourceDetectionScanRoots, sources: &mut Vec<SourceInput>) {
    for app in APP_SPECS {
        if app_exists(&roots.application_roots, app.bundle_names) {
            sources.push(app_source(app));
        }
    }
}

fn detect_work_roots(roots: &SourceDetectionScanRoots, sources: &mut Vec<SourceInput>) {
    for root in &roots.work_roots {
        if is_existing_dir(&root.path) {
            let label = root
                .root_uri
                .rsplit('/')
                .next()
                .filter(|value| !value.is_empty())
                .unwrap_or(root.root_uri.as_str());
            sources.push(path_source(
                "finder",
                label,
                &root.root_uri,
                FILE_RECIPE,
                "stat",
            ));
        }
    }
}

fn detect_cloud_roots(roots: &SourceDetectionScanRoots, sources: &mut Vec<SourceInput>) {
    if let Some(root) = &roots.icloud_drive_root {
        if is_existing_dir(&root.path) {
            sources.push(path_source(
                "cloud",
                "iCloud Drive",
                &root.root_uri,
                ICLOUD_RECIPE,
                "stat",
            ));
        }
    }

    if let Some(root) = &roots.cloud_storage_root {
        if let Ok(entries) = fs::read_dir(&root.path) {
            for entry in entries.flatten() {
                let Ok(file_type) = entry.file_type() else {
                    continue;
                };
                if !file_type.is_dir() {
                    continue;
                }
                let entry_name = entry.file_name();
                let Some(entry_name) = entry_name.to_str() else {
                    continue;
                };
                if entry_name.is_empty() || entry_name.starts_with('.') {
                    continue;
                }

                let root_uri = format!(
                    "{}/{}",
                    root.root_uri.trim_end_matches('/'),
                    entry_name.trim_start_matches('/')
                );
                let label = cloud_storage_label(entry_name);
                sources.push(path_source(
                    "cloud",
                    &label,
                    &root_uri,
                    CLOUD_STORAGE_RECIPE,
                    "cloud-storage-listing",
                ));
            }
        }
    }

    if let Some(root) = &roots.legacy_dropbox_root {
        if is_existing_dir(&root.path) {
            sources.push(path_source(
                "cloud",
                "Dropbox",
                &root.root_uri,
                DROPBOX_RECIPE,
                "stat",
            ));
        }
    }
}

fn detect_system_sources(sources: &mut Vec<SourceInput>) {
    for app in SYSTEM_SOURCE_SPECS {
        sources.push(app_source(app));
    }
}

fn app_source(app: &AppSpec) -> SourceInput {
    SourceInput {
        id: Some(stable_source_id("app", app.bundle_id)),
        adapter: "app".to_string(),
        label: app.label.to_string(),
        kind: app.recipe.kind.to_string(),
        root_uri: Some(app.bundle_id.to_string()),
        health: "available".to_string(),
        config: recipe_config(app.recipe, "stat"),
    }
}

fn path_source(
    adapter: &str,
    label: &str,
    root_uri: &str,
    recipe: ConnectorRecipeSpec,
    detection_method: &str,
) -> SourceInput {
    SourceInput {
        id: Some(stable_source_id(adapter, root_uri)),
        adapter: adapter.to_string(),
        label: label.to_string(),
        kind: recipe.kind.to_string(),
        root_uri: Some(root_uri.to_string()),
        health: "available".to_string(),
        config: recipe_config(recipe, detection_method),
    }
}

pub fn user_selected_folder_source(path: &Path) -> SourceInput {
    let root_uri = path.to_string_lossy().to_string();
    let label = path
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty())
        .unwrap_or(root_uri.as_str());

    path_source("finder", label, &root_uri, FILE_RECIPE, "user-selected")
}

fn recipe_config(recipe: ConnectorRecipeSpec, detection_method: &str) -> serde_json::Value {
    json!({
        "connectorRecipe": {
            "adapter": recipe.adapter,
            "kind": recipe.kind,
            "recommendedPack": recipe.recommended_pack,
            "recommendedConnector": recipe.recommended_connector,
        },
        "detection": {
            "level": 0,
            "method": detection_method,
        },
    })
}

fn stable_source_id(adapter: &str, root_uri: &str) -> String {
    format!("{adapter}:{root_uri}")
}

fn app_exists(application_roots: &[PathBuf], bundle_names: &[&str]) -> bool {
    application_roots.iter().any(|root| {
        bundle_names
            .iter()
            .any(|bundle_name| is_existing_dir(&root.join(bundle_name)))
    })
}

fn is_existing_dir(path: &Path) -> bool {
    fs::metadata(path)
        .map(|metadata| metadata.is_dir())
        .unwrap_or(false)
}

fn cloud_storage_label(entry_name: &str) -> String {
    let normalized = entry_name.to_ascii_lowercase();
    if normalized.contains("dropbox") {
        "Dropbox".to_string()
    } else if normalized.contains("googledrive") || normalized.contains("google drive") {
        "Google Drive".to_string()
    } else if normalized.contains("onedrive") || normalized.contains("one drive") {
        "OneDrive".to_string()
    } else {
        "Cloud Storage Sync Root".to_string()
    }
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

const BROWSER_RECOMMENDED_CONNECTOR: &str = "Install browser companion";
const COMMUNICATION_RECOMMENDED_CONNECTOR: &str = "Connect communication adapter";
const WORKSPACE_RECOMMENDED_CONNECTOR: &str = "Connect workspace adapter";
const OFFICE_RECOMMENDED_CONNECTOR: &str = "Use local file indexing for documents";

const FILE_RECIPE: ConnectorRecipeSpec = ConnectorRecipeSpec {
    adapter: "files.finder",
    kind: "local",
    recommended_pack: "Essential Local",
    recommended_connector: "Select folders for indexing",
};

const ICLOUD_RECIPE: ConnectorRecipeSpec = ConnectorRecipeSpec {
    adapter: "cloud.icloud-drive",
    kind: "cloud",
    recommended_pack: "Essential Local",
    recommended_connector: "Select synced folders for indexing",
};

const CLOUD_STORAGE_RECIPE: ConnectorRecipeSpec = ConnectorRecipeSpec {
    adapter: "cloud.sync-root",
    kind: "cloud",
    recommended_pack: "Essential Local",
    recommended_connector: "Select synced folders for indexing",
};

const DROPBOX_RECIPE: ConnectorRecipeSpec = ConnectorRecipeSpec {
    adapter: "cloud.dropbox",
    kind: "cloud",
    recommended_pack: "Essential Local",
    recommended_connector: "Select synced folders for indexing",
};

const APP_SPECS: &[AppSpec] = &[
    AppSpec {
        label: "Google Chrome",
        bundle_id: "com.google.Chrome",
        bundle_names: &["Google Chrome.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "browser.chrome",
            kind: "browser",
            recommended_pack: "Web Work",
            recommended_connector: BROWSER_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Safari",
        bundle_id: "com.apple.Safari",
        bundle_names: &["Safari.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "browser.safari",
            kind: "browser",
            recommended_pack: "Web Work",
            recommended_connector: BROWSER_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Arc",
        bundle_id: "company.thebrowser.Browser",
        bundle_names: &["Arc.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "browser.arc",
            kind: "browser",
            recommended_pack: "Web Work",
            recommended_connector: BROWSER_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Firefox",
        bundle_id: "org.mozilla.firefox",
        bundle_names: &["Firefox.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "browser.firefox",
            kind: "browser",
            recommended_pack: "Web Work",
            recommended_connector: BROWSER_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Brave Browser",
        bundle_id: "com.brave.Browser",
        bundle_names: &["Brave Browser.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "browser.brave",
            kind: "browser",
            recommended_pack: "Web Work",
            recommended_connector: BROWSER_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Microsoft Edge",
        bundle_id: "com.microsoft.edgemac",
        bundle_names: &["Microsoft Edge.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "browser.edge",
            kind: "browser",
            recommended_pack: "Web Work",
            recommended_connector: BROWSER_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Apple Mail",
        bundle_id: "com.apple.mail",
        bundle_names: &["Mail.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "mail.apple",
            kind: "app",
            recommended_pack: "Communication",
            recommended_connector: COMMUNICATION_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Microsoft Outlook",
        bundle_id: "com.microsoft.Outlook",
        bundle_names: &["Microsoft Outlook.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "mail.outlook",
            kind: "app",
            recommended_pack: "Communication",
            recommended_connector: COMMUNICATION_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Spark",
        bundle_id: "com.readdle.smartemail-Mac",
        bundle_names: &["Spark.app", "Spark Desktop.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "mail.spark",
            kind: "app",
            recommended_pack: "Communication",
            recommended_connector: COMMUNICATION_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Slack",
        bundle_id: "com.tinyspeck.slackmacgap",
        bundle_names: &["Slack.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "communication.slack",
            kind: "app",
            recommended_pack: "Communication",
            recommended_connector: COMMUNICATION_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Microsoft Teams",
        bundle_id: "com.microsoft.teams2",
        bundle_names: &["Microsoft Teams.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "communication.teams",
            kind: "app",
            recommended_pack: "Communication",
            recommended_connector: COMMUNICATION_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Discord",
        bundle_id: "com.hnc.Discord",
        bundle_names: &["Discord.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "communication.discord",
            kind: "app",
            recommended_pack: "Communication",
            recommended_connector: COMMUNICATION_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Notion",
        bundle_id: "notion.id",
        bundle_names: &["Notion.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "workspace.notion",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: WORKSPACE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Linear",
        bundle_id: "com.linear",
        bundle_names: &["Linear.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "workspace.linear",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: WORKSPACE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Figma",
        bundle_id: "com.figma.Desktop",
        bundle_names: &["Figma.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "workspace.figma",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: WORKSPACE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Microsoft Excel",
        bundle_id: "com.microsoft.Excel",
        bundle_names: &["Microsoft Excel.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "office.excel",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: OFFICE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Microsoft PowerPoint",
        bundle_id: "com.microsoft.Powerpoint",
        bundle_names: &["Microsoft PowerPoint.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "office.powerpoint",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: OFFICE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Keynote",
        bundle_id: "com.apple.iWork.Keynote",
        bundle_names: &["Keynote.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "office.keynote",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: OFFICE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Pages",
        bundle_id: "com.apple.iWork.Pages",
        bundle_names: &["Pages.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "office.pages",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: OFFICE_RECOMMENDED_CONNECTOR,
        },
    },
    AppSpec {
        label: "Numbers",
        bundle_id: "com.apple.iWork.Numbers",
        bundle_names: &["Numbers.app"],
        recipe: ConnectorRecipeSpec {
            adapter: "office.numbers",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: OFFICE_RECOMMENDED_CONNECTOR,
        },
    },
];

const SYSTEM_SOURCE_SPECS: &[AppSpec] = &[
    AppSpec {
        label: "Calendar",
        bundle_id: "com.apple.iCal",
        bundle_names: &[],
        recipe: ConnectorRecipeSpec {
            adapter: "calendar.eventkit",
            kind: "app",
            recommended_pack: "Event Memory",
            recommended_connector: "Grant calendar read access",
        },
    },
    AppSpec {
        label: "Photos",
        bundle_id: "com.apple.Photos",
        bundle_names: &[],
        recipe: ConnectorRecipeSpec {
            adapter: "photos.photokit",
            kind: "app",
            recommended_pack: "Event Memory",
            recommended_connector: "Grant Photos metadata access",
        },
    },
    AppSpec {
        label: "Reminders",
        bundle_id: "com.apple.reminders",
        bundle_names: &[],
        recipe: ConnectorRecipeSpec {
            adapter: "reminders.eventkit",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: "Grant reminders read access",
        },
    },
    AppSpec {
        label: "Notes",
        bundle_id: "com.apple.Notes",
        bundle_names: &[],
        recipe: ConnectorRecipeSpec {
            adapter: "notes.local",
            kind: "app",
            recommended_pack: "Current Work",
            recommended_connector: "Grant notes read access",
        },
    },
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contextd::audit_log;
    use crate::contextd::context_index::ContextIndex;
    use crate::contextd::source_registry::{list_sources, readiness_map};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEST_DIR: AtomicU64 = AtomicU64::new(1);

    struct TempFixture {
        root: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> Self {
            let id = NEXT_TEST_DIR.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "adaptive-surface-source-detector-{label}-{}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("fixture root should be created");
            Self { root }
        }
    }

    impl Drop for TempFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn detects_planted_apps_and_roots_without_private_content() {
        let fixture = TempFixture::new("detects");
        let roots = fixture_roots(&fixture.root, false);
        fs::create_dir_all(fixture.root.join("Applications").join("Google Chrome.app"))
            .expect("fake Chrome bundle should be created");
        fs::create_dir_all(
            fixture
                .root
                .join("home")
                .join("Applications")
                .join("Spark Desktop.app"),
        )
        .expect("fake Spark bundle should be created");
        create_standard_roots(&fixture.root);
        fs::create_dir_all(
            fixture
                .root
                .join("home")
                .join("Library")
                .join("CloudStorage")
                .join("GoogleDrive-test"),
        )
        .expect("fake CloudStorage provider should be created");

        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        let summary = detect_all_with_roots(index.connection(), &roots).expect("detect should run");
        let sources = list_sources(index.connection()).expect("sources should load");
        let ids = sources
            .iter()
            .map(|source| source.id.as_str())
            .collect::<Vec<_>>();

        assert_eq!(summary.counts_by_kind.get("browser"), Some(&1));
        assert_eq!(summary.counts_by_kind.get("app"), Some(&1));
        assert_eq!(summary.counts_by_kind.get("local"), Some(&3));
        assert_eq!(summary.counts_by_kind.get("cloud"), Some(&3));
        assert!(ids.contains(&"app:com.google.Chrome"));
        assert!(ids.contains(&"app:com.readdle.smartemail-Mac"));
        assert!(ids.contains(&"finder:~/Desktop"));
        assert!(ids.contains(&"finder:~/Documents"));
        assert!(ids.contains(&"finder:~/Downloads"));
        assert!(ids.contains(&"cloud:~/Library/Mobile Documents/com~apple~CloudDocs"));
        assert!(ids.contains(&"cloud:~/Library/CloudStorage/GoogleDrive-test"));
        assert!(ids.contains(&"cloud:~/Dropbox"));

        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");
        assert_eq!(audit_events.len(), 1);
        assert_eq!(audit_events[0].action, "source.detect");
        assert_eq!(audit_events[0].details["local"].as_u64(), Some(3));
    }

    #[test]
    fn detection_rerun_is_idempotent_and_writes_one_audit_row_per_run() {
        let fixture = TempFixture::new("idempotent");
        let roots = fixture_roots(&fixture.root, false);
        fs::create_dir_all(fixture.root.join("Applications").join("Firefox.app"))
            .expect("fake Firefox bundle should be created");
        create_standard_roots(&fixture.root);

        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        detect_all_with_roots(index.connection(), &roots).expect("first detect should run");
        let first_sources = list_sources(index.connection()).expect("sources should load");

        detect_all_with_roots(index.connection(), &roots).expect("second detect should run");
        let second_sources = list_sources(index.connection()).expect("sources should reload");
        let audit_events = audit_log::query_recent(index.connection(), 10).expect("audit should query");

        assert_eq!(first_sources.len(), second_sources.len());
        assert_eq!(second_sources.iter().filter(|source| source.id == "app:org.mozilla.firefox").count(), 1);
        assert_eq!(audit_events.iter().filter(|event| event.action == "source.detect").count(), 2);
    }

    #[test]
    fn detector_stores_connector_recipe_mapping() {
        let fixture = TempFixture::new("recipe");
        let roots = fixture_roots(&fixture.root, false);
        fs::create_dir_all(fixture.root.join("Applications").join("Google Chrome.app"))
            .expect("fake Chrome bundle should be created");
        fs::create_dir_all(fixture.root.join("home").join("Documents"))
            .expect("fake Documents root should be created");

        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        detect_all_with_roots(index.connection(), &roots).expect("detect should run");
        let sources = list_sources(index.connection()).expect("sources should load");
        let chrome = sources
            .iter()
            .find(|source| source.id == "app:com.google.Chrome")
            .expect("Chrome source should exist");
        let documents = sources
            .iter()
            .find(|source| source.id == "finder:~/Documents")
            .expect("Documents source should exist");

        assert_eq!(chrome.config["connectorRecipe"]["adapter"], "browser.chrome");
        assert_eq!(chrome.config["connectorRecipe"]["kind"], "browser");
        assert_eq!(chrome.config["connectorRecipe"]["recommendedPack"], "Web Work");
        assert_eq!(
            chrome.config["connectorRecipe"]["recommendedConnector"],
            "Install browser companion"
        );
        assert_eq!(documents.config["connectorRecipe"]["adapter"], "files.finder");
        assert_eq!(documents.config["connectorRecipe"]["kind"], "local");
    }

    #[test]
    fn readiness_uses_connector_recipe_recommendations() {
        let fixture = TempFixture::new("readiness");
        let roots = fixture_roots(&fixture.root, true);
        fs::create_dir_all(fixture.root.join("Applications").join("Google Chrome.app"))
            .expect("fake Chrome bundle should be created");
        fs::create_dir_all(fixture.root.join("home").join("Documents"))
            .expect("fake Documents root should be created");

        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        detect_all_with_roots(index.connection(), &roots).expect("detect should run");
        let readiness = readiness_map(index.connection()).expect("readiness should load");

        let recommendation_for = |id: &str| {
            readiness
                .sources
                .iter()
                .find(|source| source.source.id == id)
                .map(|source| source.recommended_next_step.as_str())
                .unwrap_or("")
        };

        assert_eq!(
            recommendation_for("app:com.google.Chrome"),
            "Install browser companion for Google Chrome."
        );
        assert_eq!(
            recommendation_for("finder:~/Documents"),
            "Select folders for indexing from Documents."
        );
        assert_eq!(
            recommendation_for("app:com.apple.iCal"),
            "Grant calendar read access for Calendar."
        );
    }

    #[test]
    fn detects_real_defaults_for_report_without_private_content() {
        let index = ContextIndex::open_in_memory().expect("in-memory index should initialize");
        let summary = detect_all(index.connection()).expect("real default detection should run");

        println!(
            "context_detect_sources counts by kind: {:?}",
            summary.counts_by_kind
        );

        assert!(summary.detected_source_count >= SYSTEM_SOURCE_SPECS.len());
    }

    fn fixture_roots(root: &Path, include_system_sources: bool) -> SourceDetectionScanRoots {
        let home = root.join("home");
        SourceDetectionScanRoots {
            application_roots: vec![
                root.join("Applications"),
                home.join("Applications"),
                root.join("System").join("Applications"),
            ],
            work_roots: vec![
                DetectionPathRoot::new(home.join("Desktop"), "~/Desktop"),
                DetectionPathRoot::new(home.join("Documents"), "~/Documents"),
                DetectionPathRoot::new(home.join("Downloads"), "~/Downloads"),
            ],
            icloud_drive_root: Some(DetectionPathRoot::new(
                home.join("Library")
                    .join("Mobile Documents")
                    .join("com~apple~CloudDocs"),
                "~/Library/Mobile Documents/com~apple~CloudDocs",
            )),
            cloud_storage_root: Some(DetectionPathRoot::new(
                home.join("Library").join("CloudStorage"),
                "~/Library/CloudStorage",
            )),
            legacy_dropbox_root: Some(DetectionPathRoot::new(home.join("Dropbox"), "~/Dropbox")),
            include_system_sources,
        }
    }

    fn create_standard_roots(root: &Path) {
        let home = root.join("home");
        for path in [
            home.join("Desktop"),
            home.join("Documents"),
            home.join("Downloads"),
            home.join("Library")
                .join("Mobile Documents")
                .join("com~apple~CloudDocs"),
            home.join("Library").join("CloudStorage"),
            home.join("Dropbox"),
        ] {
            fs::create_dir_all(path).expect("standard fixture root should be created");
        }
    }
}
