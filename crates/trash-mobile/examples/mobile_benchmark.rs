//! Measure the same release-mode Rust entry points used by the applications.
use std::{fs, path::PathBuf, time::Instant};
use tempfile::tempdir;
use trash_mobile::{edition_references, Bounds, Context, PlaceFilter, Release};

fn sample<T>(label: &str, count: usize, mut operation: impl FnMut() -> T) {
    let mut times = Vec::with_capacity(count);
    for _ in 0..count {
        let start = Instant::now();
        let result = std::hint::black_box(operation());
        times.push(start.elapsed().as_secs_f64() * 1000.0);
        drop(result);
    }
    times.sort_by(f64::total_cmp);
    println!(
        "{label}: n={count} min={:.3} ms median={:.3} ms max={:.3} ms",
        times[0],
        times[count / 2],
        times[count - 1]
    );
}

fn main() {
    let dir = tempdir().unwrap();
    let root = PathBuf::from(std::env::args().nth(1).expect("edition root directory"));
    let pointer = edition_references(fs::read(root.join("current.json")).unwrap()).unwrap();
    let release = Release::inspect(
        dir.path().to_str().unwrap().into(),
        pointer[0].id.clone(),
        fs::read(root.join(&pointer[0].url)).unwrap(),
    )
    .unwrap();
    println!("edition {} {}", release.source_revision(), release.id());
    for name in ["sorting", "region-taichung"] {
        let pack = release.pack(name.into()).unwrap();
        println!("{name}: {} bytes", pack.bytes);
        release
            .install_pack(name.into(), fs::read(root.join(pack.url)).unwrap())
            .unwrap();
    }
    sample("cold parsed sorting (warm filesystem)", 5, || {
        release.sorting().unwrap()
    });
    sample("cold parsed sorting plus first Taipei verdict", 5, || {
        let edition = release.sorting().unwrap();
        edition
            .guidance(
                "bamboo-shoot-husk".into(),
                Context {
                    area: "taipei".into(),
                    date: "2026-12-04".into(),
                    district: None,
                    village: None,
                },
                None,
            )
            .unwrap()
    });
    let edition = release.sorting().unwrap();
    sample("warm exact search", 25, || edition.search("筍殼".into(), 9));
    sample("warm phonetic search", 25, || {
        edition.search("寶特貧".into(), 9)
    });
    sample(
        "cold Taichung opening and index (warm filesystem)",
        5,
        || release.open_region("taichung".into()).unwrap(),
    );
    let regional = release.open_region("taichung".into()).unwrap();
    sample("warm Taichung visible bounds", 25, || {
        regional
            .list(PlaceFilter {
                kind: "schedule".into(),
                date: Some("2026-12-04".into()),
                district: String::new(),
                query: String::new(),
                stream: String::new(),
                route: String::new(),
                limit: 1000,
                inventory: None,
                bounds: Some(Bounds {
                    south: 24.12,
                    west: 120.64,
                    north: 24.18,
                    east: 120.72,
                }),
            })
            .unwrap()
    });
}
