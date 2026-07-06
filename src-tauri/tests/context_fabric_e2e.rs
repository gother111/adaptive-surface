//! End-to-end demonstration of the Context Fabric pipeline (Sprint 1 + 2).
//!
//! Planner-authored integration test. Run with:
//!   cargo test --test context_fabric_e2e -- --nocapture
//!
//! Walks the full flow against a scratch folder: register → grant L1 →
//! metadata index → search (filename level) → grant L3 → extract →
//! search (content level) → evidence → revoke → denial.

use adaptive_surface_lib::contextd::{
    context_index::ContextIndex,
    embeddings::{self, FixtureEmbedder},
    extractors, file_indexer,
    retrieval::{self, ContextQuery},
    ContextdService, PermissionGrantRequest, PermissionLevel,
};
use std::fs;
use std::path::PathBuf;

fn scratch(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("context-fabric-e2e-{label}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("scratch dir");
    dir
}

fn minimal_pdf_bytes(text: &str) -> Vec<u8> {
    let stream = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
    let objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>".to_string(),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
        format!("<< /Length {} >>\nstream\n{}\nendstream", stream.len(), stream),
    ];
    let mut output = String::from("%PDF-1.4\n");
    let mut offsets = Vec::new();
    for (index, object) in objects.iter().enumerate() {
        offsets.push(output.as_bytes().len());
        output.push_str(&format!("{} 0 obj\n{}\nendobj\n", index + 1, object));
    }
    let xref_offset = output.as_bytes().len();
    output.push_str("xref\n0 6\n0000000000 65535 f \n");
    for offset in offsets {
        output.push_str(&format!("{offset:010} 00000 n \n"));
    }
    output.push_str(&format!(
        "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n"
    ));
    output.into_bytes()
}

#[test]
fn context_fabric_end_to_end_demo() {
    let work = scratch("work");
    let db_dir = scratch("db");

    // ---- Seed a believable scratch workspace -------------------------------
    fs::write(
        work.join("Nordic AI Conference Agenda.md"),
        "day one keynotes",
    )
    .unwrap();
    fs::write(
        work.join("Conference travel checklist.txt"),
        "passport, charger",
    )
    .unwrap();
    fs::write(work.join("Groceries list.md"), "milk, eggs").unwrap();
    fs::write(
        work.join("Q3 planning.pdf"),
        minimal_pdf_bytes("October conference budget and sponsor pricing overview"),
    )
    .unwrap();
    let nested = work.join("node_modules");
    fs::create_dir_all(&nested).unwrap();
    fs::write(nested.join("should-never-appear.md"), "skip me").unwrap();

    let db_path = db_dir.join("context.db");
    let service = ContextdService::open(db_path.clone()).expect("service");

    // ---- 1. Register folder + Level 1 grant (what onboarding does) ---------
    let registration = service
        .register_folder_source(work.to_string_lossy().to_string())
        .expect("register folder");
    let source_id = registration.source.id.clone();
    println!("\n=== 1. REGISTERED SOURCE ===");
    println!("source: {source_id}");
    println!(
        "grant:  level {} via {}",
        registration.grant.level.as_i64(),
        registration.grant.granted_via.clone().unwrap_or_default()
    );

    // ---- 2. Metadata index (Level 1) ----------------------------------------
    let summary = file_indexer::index_source(&service, &source_id).expect("index");
    println!("\n=== 2. METADATA INDEX RUN ===");
    println!("{summary:?}");
    assert_eq!(summary.indexed, 4, "node_modules content must be skipped");

    // ---- 3. Search at Level 1: filename tokens only -------------------------
    let results = service
        .search(ContextQuery {
            text: Some("conference".to_string()),
            ..ContextQuery::default()
        })
        .expect("search L1");
    println!("\n=== 3. SEARCH 'conference' (metadata only) ===");
    for result in &results {
        println!("  {:.3}  {}", result.score, result.object.title);
        for evidence in &result.evidence {
            println!("         why: {} — {}", evidence.kind, evidence.label);
        }
    }
    assert_eq!(results.len(), 2, "two files carry 'conference' in the name");

    // ---- 4. Content search FAILS before Level 3 ----------------------------
    let premature = service
        .search(ContextQuery {
            text: Some("sponsor pricing".to_string()),
            ..ContextQuery::default()
        })
        .expect("search should run");
    println!("\n=== 4. SEARCH 'sponsor pricing' BEFORE content grant ===");
    println!("  results: {} (content not yet extracted)", premature.len());
    assert!(premature.is_empty());

    // ---- 5. Grant Level 3 + extract -----------------------------------------
    service
        .grant_permission(PermissionGrantRequest {
            source_id: source_id.clone(),
            level: PermissionLevel::Content,
            scope: serde_json::json!({ "demo": true }),
            granted_via: Some("e2e-demo".to_string()),
        })
        .expect("content grant");
    let queued = extractors::enqueue_source(&service, &source_id).expect("enqueue");
    let drained = extractors::drain(&service, &source_id, None).expect("drain");
    println!("\n=== 5. CONTENT EXTRACTION (after Level 3 grant) ===");
    println!("  queued: {queued}, drain: {drained:?}");

    // ---- 6. Content search now works, with evidence -------------------------
    let hits = service
        .search(ContextQuery {
            text: Some("sponsor pricing".to_string()),
            ..ContextQuery::default()
        })
        .expect("search L3");
    println!("\n=== 6. SEARCH 'sponsor pricing' AFTER extraction ===");
    for result in &hits {
        println!("  {:.3}  {}", result.score, result.object.title);
        println!("         preview: {:?}", result.object.text_preview);
        for evidence in &result.evidence {
            println!("         why: {} — {}", evidence.kind, evidence.label);
        }
    }
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].object.title, "Q3 planning.pdf");

    // ---- 7. Semantic retrieval finds a lexical-miss paraphrase --------------
    let read_index = ContextIndex::open(db_path.clone()).expect("semantic read index");
    let lexical_miss = retrieval::search(
        read_index.connection(),
        ContextQuery {
            text: Some("funding estimate".to_string()),
            ..ContextQuery::default()
        },
    )
    .expect("lexical-only search should run");
    assert!(lexical_miss.is_empty(), "fixture phrase should miss lexical FTS");

    let embedder = FixtureEmbedder::default();
    let embedded = embeddings::embed_source(&service, &embedder, &source_id, Some(50))
        .expect("semantic embedding");
    println!("\n=== 7. SEMANTIC EMBEDDING ===");
    println!("  embed: {embedded:?}");
    assert!(embedded.embedded > 0);

    let read_index = ContextIndex::open(db_path).expect("semantic read index");
    let semantic_hits = retrieval::search_with_semantic(
        read_index.connection(),
        ContextQuery {
            text: Some("funding estimate".to_string()),
            ..ContextQuery::default()
        },
        &embedder,
    )
    .expect("semantic search should run");
    println!("\n=== 8. SEMANTIC SEARCH 'funding estimate' ===");
    for result in &semantic_hits {
        println!("  {:.3}  {}", result.score, result.object.title);
        for evidence in &result.evidence {
            println!("         why: {} — {}", evidence.kind, evidence.label);
        }
    }
    assert_eq!(semantic_hits.first().map(|result| result.object.title.as_str()), Some("Q3 planning.pdf"));
    assert!(semantic_hits[0]
        .evidence
        .iter()
        .any(|evidence| evidence.kind == "semantic-match"));

    // ---- 9. Revoke → indexing refused, audited ------------------------------
    let grants = service.list_grants(source_id.clone()).expect("grants");
    for grant in grants.iter().filter(|grant| grant.revoked_at.is_none()) {
        service.revoke_permission(grant.id.clone()).expect("revoke");
    }
    let refused = file_indexer::index_source(&service, &source_id);
    println!("\n=== 9. AFTER REVOKING ALL GRANTS ===");
    println!("  re-index attempt: {:?}", refused.as_ref().err().map(|e| &e.message));
    assert!(refused.is_err(), "revoked source must refuse indexing");

    println!("\n=== E2E DEMO COMPLETE ===\n");

    let _ = fs::remove_dir_all(&work);
    let _ = fs::remove_dir_all(&db_dir);
}
