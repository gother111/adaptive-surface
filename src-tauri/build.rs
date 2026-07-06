fn main() {
    #[cfg(target_os = "macos")]
    {
        cc::Build::new()
            .file("src/native_helpers/eventkit_bridge.m")
            .flag("-fobjc-arc")
            .compile("eventkit_bridge");
        cc::Build::new()
            .file("src/native_helpers/contacts_bridge.m")
            .flag("-fobjc-arc")
            .compile("contacts_bridge");
        cc::Build::new()
            .file("src/native_helpers/photokit_bridge.m")
            .flag("-fobjc-arc")
            .compile("photokit_bridge");
        cc::Build::new()
            .file("src/native_helpers/speech_bridge.m")
            .flag("-fobjc-arc")
            .compile("speech_bridge");
        println!("cargo:rerun-if-changed=src/native_helpers/eventkit_bridge.m");
        println!("cargo:rerun-if-changed=src/native_helpers/contacts_bridge.m");
        println!("cargo:rerun-if-changed=src/native_helpers/photokit_bridge.m");
        println!("cargo:rerun-if-changed=src/native_helpers/speech_bridge.m");
        println!("cargo:rustc-link-lib=framework=Contacts");
        println!("cargo:rustc-link-lib=framework=EventKit");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=Photos");
        println!("cargo:rustc-link-lib=framework=Speech");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
    }

    tauri_build::build()
}
