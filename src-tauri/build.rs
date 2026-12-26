fn main() {
    for path in ["src/alpha.c", "src/stb_dxt.h"] {
        println!("cargo:rerun-if-changed={path}");
    }
    let dest = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("hs-alpha");
    assert!(std::process::Command::new("clang")
        .args([
            "-O3",
            "-I/opt/homebrew/include",
            "-L/opt/homebrew/lib",
            "src/alpha.c",
            "-lavformat",
            "-lavcodec",
            "-lavutil",
            "-o"
        ])
        .arg(&dest)
        .status()
        .unwrap()
        .success());
    println!("cargo:rustc-env=HS_ALPHA={}", dest.display());
    tauri_build::build()
}
