use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const CONTEXT_CAPSULE_VERSION: u8 = 1;
pub const CONTEXT_CAPSULE_PERSISTENCE_VERSION: u8 = 1;
pub const MAX_ITEMS: usize = 8;
pub const MAX_LABEL_SCALARS: usize = 160;
pub const MAX_IDENTIFIER_BYTES: usize = 128;
pub const MAX_PLAINTEXT_BYTES: usize = 32 * 1024;
pub const JS_MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
pub const PERMISSION_CONTEXT_VERSION: u8 = 1;
pub const MAX_TRUSTED_FILE_ROOTS: usize = 32;
pub const MAX_PATH_BYTES: usize = 4_096;
pub const MAX_CONTEXT_SOURCES: usize = 16;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SurfaceKind {
    EmailDraft,
    Calendar,
    Mail,
    Notes,
    Reminders,
    Files,
    Document,
    Table,
    Chart,
    IntentDebug,
    CapabilityStatus,
    EmailList,
    EmailDetail,
    EmailDashboard,
    CalendarDay,
    ReminderList,
    NotesList,
    NoteDetail,
    Contacts,
    FileDetail,
    SearchResults,
    CommandError,
    UnsupportedContext,
    Approval,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SurfaceRole {
    Primary,
    Supporting,
    Temporary,
    Debug,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub enum SurfaceZone {
    #[serde(rename = "leftRail")]
    LeftRail,
    #[serde(rename = "rightRail")]
    RightRail,
    #[serde(rename = "bottomDock")]
    BottomDock,
    #[serde(rename = "main")]
    Main,
    #[serde(rename = "left")]
    Left,
    #[serde(rename = "right")]
    Right,
    #[serde(rename = "top_left")]
    TopLeft,
    #[serde(rename = "bottom_left")]
    BottomLeft,
    #[serde(rename = "bottom")]
    Bottom,
    #[serde(rename = "overlay")]
    Overlay,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SurfaceStatus {
    Active,
    Collapsed,
    Hidden,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceMode {
    Idle,
    Drafting,
    Reviewing,
    Researching,
    Composing,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CognitiveOperation {
    Orient,
    Investigate,
    Compare,
    Compose,
    Sequence,
    Spatialize,
    Monitor,
    Commit,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DurableWorkflowObjectKindV1 {
    Decision,
    ResearchSet,
    Plan,
    Record,
    Message,
    Schedule,
    Case,
    Dataset,
    System,
    Transaction,
    Artifact,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DurableObjectiveKindV1 {
    DraftEmail,
    ReplyToEmail,
    SummarizeEmailOrThread,
    ShowCalendar,
    ScheduleMeeting,
    PrepareMeeting,
    SearchNotes,
    SummarizeNotes,
    CreateReminder,
    ShowReminders,
    SearchFiles,
    SummarizeFile,
    AnalyzeFileOrTable,
    CreateChart,
    CatchUp,
    CreateDecisionBrief,
    CreateStatusReport,
    CompareOptions,
    CompareMailActionGroups,
    QuickNote,
    Unknown,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum DurableCriterionKindV1 {
    Cost,
    Time,
    Risk,
    Feasibility,
    Quality,
    Status,
    Dependency,
    Evidence,
    StakeholderInput,
    Other,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum DurableSourceKindV1 {
    Mail,
    Calendar,
    Notes,
    Reminders,
    Files,
    Surface,
    Manual,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DurableResumeModeV1 {
    OrientationRequiresRefresh,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DurableContextCapsuleTaskIdentityV1 {
    pub workflow_object_kind: DurableWorkflowObjectKindV1,
    pub objective_kind: DurableObjectiveKindV1,
    pub item_count: u8,
    pub has_more: bool,
    pub criterion_kinds: Vec<DurableCriterionKindV1>,
    pub source_kinds: Vec<DurableSourceKindV1>,
    pub resume_mode: DurableResumeModeV1,
}

impl DurableContextCapsuleTaskIdentityV1 {
    fn validate(&self) -> Result<(), CapsuleFailure> {
        if self.item_count as usize > MAX_ITEMS
            || (self.has_more && self.item_count as usize != MAX_ITEMS)
            || self.criterion_kinds.len() > 4
            || self.source_kinds.len() > MAX_ITEMS
        {
            return Err(CapsuleFailure::corrupt());
        }
        let criterion_kinds = self.criterion_kinds.iter().copied().collect::<BTreeSet<_>>();
        let source_kinds = self.source_kinds.iter().copied().collect::<BTreeSet<_>>();
        if criterion_kinds.len() != self.criterion_kinds.len()
            || source_kinds.len() != self.source_kinds.len()
        {
            return Err(CapsuleFailure::corrupt());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReversibleHistoryStatus {
    Available,
    Used,
    Expired,
    Unavailable,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextCapsuleSurfaceV1 {
    pub id: String,
    pub kind: SurfaceKind,
    pub role: SurfaceRole,
    pub zone: SurfaceZone,
    pub status: SurfaceStatus,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextCapsuleWorkspaceV1 {
    pub session_id: String,
    pub active: bool,
    pub primary_surface_id: Option<String>,
    pub current_goal: Option<String>,
    pub mode: WorkspaceMode,
    pub surfaces: Vec<ContextCapsuleSurfaceV1>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextActionReferenceV1 {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompletedActionReferenceV1 {
    pub id: String,
    pub label: String,
    pub completed_at: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceReferenceV1 {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReversibleHistoryEntryV1 {
    pub id: String,
    pub action_id: String,
    pub label: String,
    pub completed_at: u64,
    pub rollback_id: Option<String>,
    pub status: ReversibleHistoryStatus,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextCapsuleSemanticStateV1 {
    pub operation: CognitiveOperation,
    pub plan_id: Option<String>,
    pub presentation_id: Option<String>,
    pub focused_semantic_id: Option<String>,
    pub selected_semantic_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextCapsuleContinuityV1 {
    pub scope_labels: Vec<String>,
    pub filter_labels: Vec<String>,
    pub assumption_labels: Vec<String>,
    pub unresolved_labels: Vec<String>,
    pub last_completed_action: Option<CompletedActionReferenceV1>,
    pub next_intended_action: Option<ContextActionReferenceV1>,
    pub source_references: Vec<SourceReferenceV1>,
    pub pending_approval_ids: Vec<String>,
    pub reversible_history: Vec<ReversibleHistoryEntryV1>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextCapsuleV1 {
    pub version: u8,
    pub id: String,
    pub captured_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_identity: Option<DurableContextCapsuleTaskIdentityV1>,
    pub workspace: ContextCapsuleWorkspaceV1,
    pub semantic: ContextCapsuleSemanticStateV1,
    pub continuity: ContextCapsuleContinuityV1,
}

impl ContextCapsuleV1 {
    pub fn from_json_bytes(value: &[u8]) -> Result<Self, CapsuleFailure> {
        if value.len() > MAX_PLAINTEXT_BYTES {
            return Err(CapsuleFailure::corrupt());
        }
        let capsule: Self = serde_json::from_slice(value).map_err(|_| CapsuleFailure::corrupt())?;
        capsule.validate()?;
        Ok(capsule)
    }

    pub fn to_json_bytes(&self) -> Result<Vec<u8>, CapsuleFailure> {
        self.validate()?;
        let bytes = serde_json::to_vec(self).map_err(|_| CapsuleFailure::corrupt())?;
        if bytes.len() > MAX_PLAINTEXT_BYTES {
            return Err(CapsuleFailure::corrupt());
        }
        Ok(bytes)
    }

    pub fn validate(&self) -> Result<(), CapsuleFailure> {
        if self.version != CONTEXT_CAPSULE_VERSION {
            return Err(CapsuleFailure::unsupported_version());
        }
        validate_identifier(&self.id)?;
        validate_timestamp(self.captured_at)?;
        if is_durable_context_capsule_identifier(&self.id) && self.task_identity.is_none() {
            return Err(CapsuleFailure::corrupt());
        }
        if let Some(task_identity) = &self.task_identity {
            task_identity.validate()?;
        }
        validate_identifier(&self.workspace.session_id)?;
        validate_optional_identifier(self.workspace.primary_surface_id.as_deref())?;
        validate_optional_label(self.workspace.current_goal.as_deref())?;
        validate_bounded(&self.workspace.surfaces)?;
        validate_unique(self.workspace.surfaces.iter().map(|surface| surface.id.as_str()))?;
        for surface in &self.workspace.surfaces {
            validate_identifier(&surface.id)?;
            validate_timestamp(surface.created_at)?;
            validate_timestamp(surface.updated_at)?;
        }
        if self.workspace.primary_surface_id.as_ref().is_some_and(|primary| {
            !self.workspace.surfaces.iter().any(|surface| &surface.id == primary)
        }) {
            return Err(CapsuleFailure::corrupt());
        }

        validate_optional_identifier(self.semantic.plan_id.as_deref())?;
        validate_optional_identifier(self.semantic.presentation_id.as_deref())?;
        validate_optional_identifier(self.semantic.focused_semantic_id.as_deref())?;
        validate_identifier_list(&self.semantic.selected_semantic_ids)?;

        validate_label_list(&self.continuity.scope_labels)?;
        validate_label_list(&self.continuity.filter_labels)?;
        validate_label_list(&self.continuity.assumption_labels)?;
        validate_label_list(&self.continuity.unresolved_labels)?;
        if let Some(action) = &self.continuity.last_completed_action {
            validate_identifier(&action.id)?;
            validate_label(&action.label)?;
            if let Some(completed_at) = action.completed_at {
                validate_timestamp(completed_at)?;
            }
        }
        if let Some(action) = &self.continuity.next_intended_action {
            validate_identifier(&action.id)?;
            validate_label(&action.label)?;
        }
        validate_bounded(&self.continuity.source_references)?;
        validate_unique(self.continuity.source_references.iter().map(|source| source.id.as_str()))?;
        for source in &self.continuity.source_references {
            validate_identifier(&source.id)?;
            validate_label(&source.label)?;
        }
        validate_identifier_list(&self.continuity.pending_approval_ids)?;
        validate_bounded(&self.continuity.reversible_history)?;
        validate_unique(self.continuity.reversible_history.iter().map(|entry| entry.id.as_str()))?;
        for entry in &self.continuity.reversible_history {
            validate_identifier(&entry.id)?;
            validate_identifier(&entry.action_id)?;
            validate_label(&entry.label)?;
            validate_timestamp(entry.completed_at)?;
            validate_optional_identifier(entry.rollback_id.as_deref())?;
        }
        Ok(())
    }

    /// Enforces the renderer-independent privacy shape accepted by durable V1.
    /// General same-launch capsules may contain user labels, but native
    /// persistence accepts only the closed semantic projection.
    pub fn validate_durable_projection(&self) -> Result<(), CapsuleFailure> {
        self.validate()?;
        validate_durable_identity(self)?;
        if !self.workspace.active || self.workspace.surfaces.is_empty() {
            return Err(CapsuleFailure::corrupt());
        }

        for (index, surface) in self.workspace.surfaces.iter().enumerate() {
            if surface.id != format!("surface:durable:{}", index + 1) {
                return Err(CapsuleFailure::corrupt());
            }
        }
        let surface_ids = self
            .workspace
            .surfaces
            .iter()
            .map(|surface| surface.id.as_str())
            .collect::<BTreeSet<_>>();
        for reference in [
            self.workspace.primary_surface_id.as_deref(),
            self.semantic.presentation_id.as_deref(),
            self.semantic.focused_semantic_id.as_deref(),
        ]
        .into_iter()
        .flatten()
        {
            if !surface_ids.contains(reference) {
                return Err(CapsuleFailure::corrupt());
            }
        }
        if self
            .semantic
            .selected_semantic_ids
            .iter()
            .any(|identifier| !surface_ids.contains(identifier.as_str()))
            || self.semantic.plan_id.is_some()
        {
            return Err(CapsuleFailure::corrupt());
        }

        let goal = self
            .workspace
            .current_goal
            .as_deref()
            .filter(|value| is_durable_goal_label(value))
            .ok_or_else(CapsuleFailure::corrupt)?;
        let _ = goal;
        validate_single_optional_closed_label(
            &self.continuity.scope_labels,
            "Workspace scope retained",
        )?;
        validate_single_optional_closed_label(
            &self.continuity.filter_labels,
            "Filters were active",
        )?;
        validate_single_optional_closed_label(
            &self.continuity.assumption_labels,
            "Assumptions need review",
        )?;
        validate_single_optional_closed_label(
            &self.continuity.unresolved_labels,
            "Open questions remain",
        )?;

        if let Some(action) = &self.continuity.last_completed_action {
            if action.id != "action:durable:completed"
                || action.label != "Previous step completed"
            {
                return Err(CapsuleFailure::corrupt());
            }
        }
        if let Some(action) = &self.continuity.next_intended_action {
            if action.id != "action:durable:next"
                || !is_durable_next_action_label(&action.label)
            {
                return Err(CapsuleFailure::corrupt());
            }
        }

        for source in &self.continuity.source_references {
            let expected_label = match source.id.as_str() {
                "source:durable:mail" => "Mail",
                "source:durable:calendar" => "Calendar",
                "source:durable:notes" => "Notes",
                "source:durable:reminders" => "Reminders",
                "source:durable:files" => "Files",
                "source:durable:surface" => "Workspace surface",
                "source:durable:manual" => "User-provided context",
                _ => return Err(CapsuleFailure::corrupt()),
            };
            if source.label != expected_label {
                return Err(CapsuleFailure::corrupt());
            }
        }
        for (index, approval_id) in self.continuity.pending_approval_ids.iter().enumerate() {
            if approval_id != &format!("approval:durable:{}", index + 1) {
                return Err(CapsuleFailure::corrupt());
            }
        }
        for (index, entry) in self.continuity.reversible_history.iter().enumerate() {
            let position = index + 1;
            if entry.id != format!("history:durable:{position}")
                || entry.action_id != format!("action:durable:history:{position}")
                || entry.label != "Reversible action"
                || entry.rollback_id.as_ref().is_some_and(|rollback_id| {
                    rollback_id != &format!("rollback:durable:{position}")
                })
            {
                return Err(CapsuleFailure::corrupt());
            }
        }
        Ok(())
    }
}

fn validate_durable_identity(capsule: &ContextCapsuleV1) -> Result<(), CapsuleFailure> {
    if let Some(suffix) = capsule.id.strip_prefix("context-capsule:durable:") {
        let timestamp_suffix = capsule.captured_at.to_string();
        if suffix != timestamp_suffix && !is_lowercase_uuid(suffix) {
            return Err(CapsuleFailure::corrupt());
        }
        return if capsule.workspace.session_id == format!("workspace:durable:{suffix}") {
            Ok(())
        } else {
            Err(CapsuleFailure::corrupt())
        };
    }

    let suffix = capsule
        .id
        .strip_prefix("context-capsule:checkpoint:")
        .filter(|value| {
            value.len() == 16
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        })
        .ok_or_else(CapsuleFailure::corrupt)?;
    if capsule.workspace.session_id == format!("workspace:durable-checkpoint:{suffix}") {
        Ok(())
    } else {
        Err(CapsuleFailure::corrupt())
    }
}

fn is_durable_context_capsule_identifier(value: &str) -> bool {
    value.starts_with("context-capsule:durable:")
        || value.starts_with("context-capsule:checkpoint:")
}

fn is_lowercase_uuid(value: &str) -> bool {
    if value.len() != 36 {
        return false;
    }
    value.bytes().enumerate().all(|(index, byte)| {
        if matches!(index, 8 | 13 | 18 | 23) {
            byte == b'-'
        } else {
            byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
        }
    })
}

fn validate_single_optional_closed_label(
    labels: &[String],
    expected: &str,
) -> Result<(), CapsuleFailure> {
    if labels.is_empty() || (labels.len() == 1 && labels[0] == expected) {
        Ok(())
    } else {
        Err(CapsuleFailure::corrupt())
    }
}

fn is_durable_goal_label(value: &str) -> bool {
    matches!(
        value,
        "Prepare an email"
            | "Prepare an email reply"
            | "Review email context"
            | "Review the calendar"
            | "Plan a meeting"
            | "Prepare for a meeting"
            | "Find notes"
            | "Review notes"
            | "Prepare a reminder"
            | "Review reminders"
            | "Find files"
            | "Review a file"
            | "Analyze structured information"
            | "Visualize structured information"
            | "Catch up on current work"
            | "Prepare a decision"
            | "Review current status"
            | "Compare options"
            | "Compare mail priorities"
            | "Compose a note"
            | "Continue the active workflow"
            | "Review the active workspace"
            | "Investigate available information"
            | "Compare available information"
            | "Compose the current artifact"
            | "Organize the current workflow"
            | "Map current relationships"
            | "Monitor current status"
            | "Review and confirm the next action"
    )
}

fn is_durable_next_action_label(value: &str) -> bool {
    matches!(
        value,
        "mail draft"
            | "Review the summary"
            | "Review the calendar"
            | "Review the meeting plan"
            | "Continue meeting preparation"
            | "Review note results"
            | "Review the note summary"
            | "Review the reminder"
            | "Review reminders"
            | "Review file results"
            | "Review the file summary"
            | "Review the analysis"
            | "Review the visualization"
            | "Review the catch-up summary"
            | "Review the decision brief"
            | "Review the status report"
            | "Review the comparison"
            | "Review mail priorities"
            | "Review the note"
            | "Continue from the restored surface"
            | "Review available evidence"
            | "Continue composing"
            | "Review the next workflow step"
            | "Review the relationship map"
            | "Review current exceptions"
            | "Review and confirm the next action"
    )
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveContextCapsuleInputV1 {
    pub persistence_version: u8,
    pub capsule: ContextCapsuleV1,
    pub permission_context: RendererPermissionContextV1,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListContextCapsuleHeadersInputV1 {
    pub persistence_version: u8,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoadContextCapsuleInputV1 {
    pub persistence_version: u8,
    pub capsule_id: String,
    pub permission_context: RendererPermissionContextV1,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "kebab-case")]
pub enum RendererContextSourceIdV1 {
    LocalFiles,
    AppleCalendar,
    AppleReminders,
    AppleNotes,
    AppleMail,
    EmailAccount,
    Github,
    Slack,
    ChatgptHistory,
}

impl RendererContextSourceIdV1 {
    pub fn name(self) -> &'static str {
        match self {
            Self::LocalFiles => "local-files",
            Self::AppleCalendar => "apple-calendar",
            Self::AppleReminders => "apple-reminders",
            Self::AppleNotes => "apple-notes",
            Self::AppleMail => "apple-mail",
            Self::EmailAccount => "email-account",
            Self::Github => "github",
            Self::Slack => "slack",
            Self::ChatgptHistory => "chatgpt-history",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RendererContextAccessModeV1 {
    Disabled,
    Read,
    Approval,
}

impl RendererContextAccessModeV1 {
    pub fn name(self) -> &'static str {
        match self {
            Self::Disabled => "disabled",
            Self::Read => "read",
            Self::Approval => "approval",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RendererContextSourceStatusV1 {
    Ready,
    NeedsPermission,
    NeedsAuth,
    NeedsOauthConfig,
    NeedsPath,
    Planned,
}

impl RendererContextSourceStatusV1 {
    pub fn name(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::NeedsPermission => "needs-permission",
            Self::NeedsAuth => "needs-auth",
            Self::NeedsOauthConfig => "needs-oauth-config",
            Self::NeedsPath => "needs-path",
            Self::Planned => "planned",
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RendererContextSourcePermissionV1 {
    pub id: RendererContextSourceIdV1,
    pub access_mode: RendererContextAccessModeV1,
    pub status: RendererContextSourceStatusV1,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RendererPermissionContextV1 {
    pub version: u8,
    pub apple_bridge_enabled: bool,
    pub trusted_file_roots: Vec<String>,
    pub personal_file_index_path: String,
    pub context_sources: Vec<RendererContextSourcePermissionV1>,
}

impl RendererPermissionContextV1 {
    pub fn validate(&self) -> Result<(), CapsuleFailure> {
        if self.version != PERMISSION_CONTEXT_VERSION {
            return Err(CapsuleFailure::unsupported_version());
        }
        if self.trusted_file_roots.len() > MAX_TRUSTED_FILE_ROOTS
            || self.context_sources.len() > MAX_CONTEXT_SOURCES
        {
            return Err(CapsuleFailure::source_access_changed());
        }
        for root in &self.trusted_file_roots {
            validate_permission_path(root, false)?;
        }
        validate_permission_path(&self.personal_file_index_path, true)?;

        let mut roots = BTreeSet::new();
        if self.trusted_file_roots.iter().any(|root| !roots.insert(root.as_str())) {
            return Err(CapsuleFailure::source_access_changed());
        }
        let mut source_ids = BTreeSet::new();
        if self
            .context_sources
            .iter()
            .any(|source| !source_ids.insert(source.id))
        {
            return Err(CapsuleFailure::source_access_changed());
        }
        Ok(())
    }
}

fn validate_permission_path(value: &str, allow_empty: bool) -> Result<(), CapsuleFailure> {
    if (value.is_empty() && allow_empty)
        || (!value.is_empty()
            && value.trim() == value
            && value.as_bytes().len() <= MAX_PATH_BYTES)
    {
        Ok(())
    } else {
        Err(CapsuleFailure::source_access_changed())
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteContextCapsuleInputV1 {
    pub persistence_version: u8,
    pub capsule_id: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClearContextCapsulesInputV1 {
    pub persistence_version: u8,
}

pub trait VersionedInput {
    fn persistence_version(&self) -> u8;

    fn validate_version(&self) -> Result<(), CapsuleFailure> {
        if self.persistence_version() == CONTEXT_CAPSULE_PERSISTENCE_VERSION {
            Ok(())
        } else {
            Err(CapsuleFailure::unsupported_version())
        }
    }
}

impl VersionedInput for SaveContextCapsuleInputV1 {
    fn persistence_version(&self) -> u8 { self.persistence_version }
}
impl VersionedInput for ListContextCapsuleHeadersInputV1 {
    fn persistence_version(&self) -> u8 { self.persistence_version }
}
impl VersionedInput for LoadContextCapsuleInputV1 {
    fn persistence_version(&self) -> u8 { self.persistence_version }
}
impl VersionedInput for DeleteContextCapsuleInputV1 {
    fn persistence_version(&self) -> u8 { self.persistence_version }
}
impl VersionedInput for ClearContextCapsulesInputV1 {
    fn persistence_version(&self) -> u8 { self.persistence_version }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DurableContextCapsuleHeaderV1 {
    pub persistence_version: u8,
    pub capsule_version: u8,
    pub capsule_id: String,
    pub captured_at_ms: u64,
    pub expires_at_ms: u64,
}

impl DurableContextCapsuleHeaderV1 {
    pub fn validate(&self) -> Result<(), CapsuleFailure> {
        if self.persistence_version != CONTEXT_CAPSULE_PERSISTENCE_VERSION
            || self.capsule_version != CONTEXT_CAPSULE_VERSION
        {
            return Err(CapsuleFailure::unsupported_version());
        }
        validate_identifier(&self.capsule_id)?;
        validate_timestamp(self.captured_at_ms)?;
        validate_timestamp(self.expires_at_ms)?;
        if self.expires_at_ms < self.captured_at_ms {
            return Err(CapsuleFailure::corrupt());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveContextCapsuleValueV1 {
    pub header: DurableContextCapsuleHeaderV1,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListContextCapsuleHeadersValueV1 {
    pub headers: Vec<DurableContextCapsuleHeaderV1>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadContextCapsuleValueV1 {
    pub capsule: ContextCapsuleV1,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteContextCapsuleValueV1 {
    pub deleted: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearContextCapsulesValueV1 {
    pub deleted_count: usize,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ContextCapsulePersistenceErrorKindV1 {
    Expired,
    SourceAccessChanged,
    KeyUnavailable,
    Corrupt,
    UnsupportedVersion,
    Unavailable,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContextCapsulePersistenceErrorV1 {
    pub kind: ContextCapsulePersistenceErrorKindV1,
    pub retryable: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextCapsulePersistenceResultV1<Value: Serialize> {
    pub persistence_version: u8,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ContextCapsulePersistenceErrorV1>,
}

impl<Value: Serialize> ContextCapsulePersistenceResultV1<Value> {
    pub fn success(value: Value) -> Self {
        Self {
            persistence_version: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
            ok: true,
            value: Some(value),
            error: None,
        }
    }

    pub fn failure(error: CapsuleFailure) -> Self {
        Self {
            persistence_version: CONTEXT_CAPSULE_PERSISTENCE_VERSION,
            ok: false,
            value: None,
            error: Some(ContextCapsulePersistenceErrorV1 {
                kind: error.kind,
                retryable: error.retryable,
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CapsuleFailure {
    pub kind: ContextCapsulePersistenceErrorKindV1,
    pub retryable: bool,
}

impl CapsuleFailure {
    pub fn expired() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::Expired, false) }
    pub fn source_access_changed() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::SourceAccessChanged, false) }
    pub fn key_unavailable() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::KeyUnavailable, true) }
    pub fn key_unavailable_terminal() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::KeyUnavailable, false) }
    pub fn corrupt() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::Corrupt, false) }
    pub fn unsupported_version() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::UnsupportedVersion, false) }
    pub fn unavailable() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::Unavailable, true) }
    pub fn unavailable_terminal() -> Self { Self::new(ContextCapsulePersistenceErrorKindV1::Unavailable, false) }

    fn new(kind: ContextCapsulePersistenceErrorKindV1, retryable: bool) -> Self {
        Self { kind, retryable }
    }
}

pub fn validate_identifier(value: &str) -> Result<(), CapsuleFailure> {
    if value.is_empty() || value.trim() != value || value.as_bytes().len() > MAX_IDENTIFIER_BYTES {
        Err(CapsuleFailure::corrupt())
    } else {
        Ok(())
    }
}

fn validate_optional_identifier(value: Option<&str>) -> Result<(), CapsuleFailure> {
    value.map(validate_identifier).transpose().map(|_| ())
}

fn validate_label(value: &str) -> Result<(), CapsuleFailure> {
    if value.is_empty() || value.trim() != value || value.chars().count() > MAX_LABEL_SCALARS {
        Err(CapsuleFailure::corrupt())
    } else {
        Ok(())
    }
}

fn validate_optional_label(value: Option<&str>) -> Result<(), CapsuleFailure> {
    value.map(validate_label).transpose().map(|_| ())
}

fn validate_timestamp(value: u64) -> Result<(), CapsuleFailure> {
    if value <= JS_MAX_SAFE_INTEGER { Ok(()) } else { Err(CapsuleFailure::corrupt()) }
}

fn validate_bounded<Value>(values: &[Value]) -> Result<(), CapsuleFailure> {
    if values.len() <= MAX_ITEMS { Ok(()) } else { Err(CapsuleFailure::corrupt()) }
}

fn validate_unique<'a>(values: impl Iterator<Item = &'a str>) -> Result<(), CapsuleFailure> {
    let mut seen = BTreeSet::new();
    for value in values {
        if !seen.insert(value) {
            return Err(CapsuleFailure::corrupt());
        }
    }
    Ok(())
}

fn validate_identifier_list(values: &[String]) -> Result<(), CapsuleFailure> {
    validate_bounded(values)?;
    validate_unique(values.iter().map(String::as_str))?;
    values.iter().try_for_each(|value| validate_identifier(value))
}

fn validate_label_list(values: &[String]) -> Result<(), CapsuleFailure> {
    validate_bounded(values)?;
    validate_unique(values.iter().map(String::as_str))?;
    values.iter().try_for_each(|value| validate_label(value))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHARED_FIXTURE: &str = include_str!("../../../fixtures/context-capsules/v1/valid-minimal.json");
    const DURABLE_FIXTURE: &str =
        include_str!("../../../fixtures/context-capsules/v1/valid-durable-minimal.json");
    const DURABLE_CAPTURE_FIXTURE: &str =
        include_str!("../../../fixtures/context-capsules/v1/valid-durable-capture.json");

    #[test]
    fn shared_typescript_fixture_round_trips_exactly() {
        let capsule = ContextCapsuleV1::from_json_bytes(SHARED_FIXTURE.as_bytes())
            .expect("shared fixture should satisfy the Rust mirror");
        let original: serde_json::Value = serde_json::from_str(SHARED_FIXTURE).unwrap();
        let round_trip: serde_json::Value = serde_json::from_slice(&capsule.to_json_bytes().unwrap()).unwrap();
        assert_eq!(round_trip, original);
    }

    #[test]
    fn mirror_rejects_unknown_fields_and_contract_overflow() {
        let mut value: serde_json::Value = serde_json::from_str(SHARED_FIXTURE).unwrap();
        value.as_object_mut().unwrap().insert("props".into(), serde_json::json!({"raw": "secret"}));
        assert!(ContextCapsuleV1::from_json_bytes(&serde_json::to_vec(&value).unwrap()).is_err());

        let mut value: serde_json::Value = serde_json::from_str(SHARED_FIXTURE).unwrap();
        value["continuity"]["assumptionLabels"] = serde_json::json!(["x".repeat(161)]);
        assert!(ContextCapsuleV1::from_json_bytes(&serde_json::to_vec(&value).unwrap()).is_err());
    }

    #[test]
    fn durable_task_identity_is_required_and_rejects_open_or_unbounded_values() {
        let original: serde_json::Value = serde_json::from_str(DURABLE_FIXTURE).unwrap();
        let mut invalid = Vec::new();

        let mut value = original.clone();
        value.as_object_mut().unwrap().remove("taskIdentity");
        invalid.push(value);

        let mut value = original.clone();
        value["id"] = serde_json::json!("context-capsule:checkpoint:0123456789abcdef");
        value["workspace"]["sessionId"] =
            serde_json::json!("workspace:durable-checkpoint:0123456789abcdef");
        value.as_object_mut().unwrap().remove("taskIdentity");
        invalid.push(value);

        for (field, replacement) in [
            ("workflowObjectKind", serde_json::json!("private_object")),
            ("objectiveKind", serde_json::json!("private_objective")),
            ("resumeMode", serde_json::json!("restore_raw_context")),
        ] {
            let mut value = original.clone();
            value["taskIdentity"][field] = replacement;
            invalid.push(value);
        }

        let mut value = original.clone();
        value["taskIdentity"]["itemCount"] = serde_json::json!(9);
        invalid.push(value);
        let mut value = original.clone();
        value["taskIdentity"]["itemCount"] = serde_json::json!(7);
        value["taskIdentity"]["hasMore"] = serde_json::json!(true);
        invalid.push(value);

        let mut value = original.clone();
        value["taskIdentity"]["criterionKinds"] =
            serde_json::json!(["cost", "time", "risk", "quality", "status"]);
        invalid.push(value);
        let mut value = original.clone();
        value["taskIdentity"]["criterionKinds"] = serde_json::json!(["cost", "cost"]);
        invalid.push(value);
        let mut value = original.clone();
        value["taskIdentity"]["criterionKinds"] = serde_json::json!(["private_criterion"]);
        invalid.push(value);

        let mut value = original.clone();
        value["taskIdentity"]["sourceKinds"] = serde_json::json!([
            "mail", "calendar", "notes", "reminders", "files", "surface", "manual", "mail",
            "calendar",
        ]);
        invalid.push(value);
        let mut value = original.clone();
        value["taskIdentity"]["sourceKinds"] = serde_json::json!(["mail", "mail"]);
        invalid.push(value);
        let mut value = original.clone();
        value["taskIdentity"]["sourceKinds"] = serde_json::json!(["private_source"]);
        invalid.push(value);

        let mut value = original;
        value["taskIdentity"]
            .as_object_mut()
            .unwrap()
            .insert("privateHint".to_string(), serde_json::json!("secret"));
        invalid.push(value);

        for value in invalid {
            assert_eq!(
                ContextCapsuleV1::from_json_bytes(&serde_json::to_vec(&value).unwrap()),
                Err(CapsuleFailure::corrupt()),
            );
        }
    }

    #[test]
    fn native_durable_scrubber_accepts_only_the_closed_semantic_projection() {
        let durable = ContextCapsuleV1::from_json_bytes(DURABLE_FIXTURE.as_bytes()).unwrap();
        assert!(durable.validate_durable_projection().is_ok());
        let durable_capture =
            ContextCapsuleV1::from_json_bytes(DURABLE_CAPTURE_FIXTURE.as_bytes()).unwrap();
        assert!(durable_capture.validate_durable_projection().is_ok());

        let generic = ContextCapsuleV1::from_json_bytes(SHARED_FIXTURE.as_bytes()).unwrap();
        assert_eq!(generic.validate_durable_projection(), Err(CapsuleFailure::corrupt()));

        let mut variants = Vec::new();
        let mut value = durable.clone();
        value.workspace.current_goal = Some("Review /Users/private/secret.md".to_string());
        variants.push(value);
        let mut value = durable.clone();
        value.continuity.next_intended_action = Some(ContextActionReferenceV1 {
            id: "action:durable:next".to_string(),
            label: "Email casey.private@example.com".to_string(),
        });
        variants.push(value);
        let mut value = durable.clone();
        value.continuity.source_references = vec![SourceReferenceV1 {
            id: "source:MESSAGE_ID_SECRET_9021".to_string(),
            label: "Mail".to_string(),
        }];
        variants.push(value);
        let mut value = durable.clone();
        value.workspace.surfaces[0].id = "surface:SUBJECT_SECRET_6174".to_string();
        value.workspace.primary_surface_id = Some(value.workspace.surfaces[0].id.clone());
        value.semantic.presentation_id = value.workspace.primary_surface_id.clone();
        variants.push(value);

        for value in variants {
            assert!(value.validate().is_ok(), "generic V1 shape should remain valid");
            assert_eq!(
                value.validate_durable_projection(),
                Err(CapsuleFailure::corrupt()),
            );
        }
    }
}
