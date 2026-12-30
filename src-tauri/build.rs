fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=player/windows/player.cpp");
        println!("cargo:rerun-if-env-changed=HS_MPV_DIR");
        println!("cargo:rerun-if-env-changed=HS_LLVM_MINGW_DIR");
        let mpv = std::path::PathBuf::from(
            std::env::var_os("HS_MPV_DIR").expect("Set HS_MPV_DIR to the libmpv development package"),
        );
        let llvm = std::path::PathBuf::from(
            std::env::var_os("HS_LLVM_MINGW_DIR").expect("Set HS_LLVM_MINGW_DIR to LLVM-MinGW"),
        );
        cc::Build::new()
            .cpp(true)
            .include(mpv.join("include"))
            .std("c++17")
            .cpp_link_stdlib(None)
            .file("player/windows/player.cpp")
            .compile("hs_native_player");
        println!("cargo:rustc-link-search=native={}", llvm.join("x86_64-w64-mingw32/lib").display());
        println!("cargo:rustc-link-search=native={}", mpv.display());
        println!("cargo:rustc-link-lib=dylib=mpv");
        println!("cargo:rustc-link-lib=static=c++");
        println!("cargo:rustc-link-lib=static=unwind");
        for lib in ["d3d11", "dxgi", "d3dcompiler", "uuid", "ole32", "oleaut32", "propsys", "winmm"] {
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
