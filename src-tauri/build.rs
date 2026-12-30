fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=player/windows/player.cpp");
        cc::Build::new()
            .cpp(true)
            .static_crt(true)
            .flag("/std:c++17")
            .flag("/EHsc")
            .file("player/windows/player.cpp")
            .compile("hs_native_player");
        for lib in ["d3d11", "dxgi", "d3dcompiler", "mfplat", "mfuuid", "ole32", "oleaut32", "propsys", "winmm"] {
            println!("cargo:rustc-link-lib={lib}");
        }
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        tauri_build::build();
        return;
    }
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
