use anyhow::{ensure, Context, Result};
use serde_json::Value;
use std::{io::Seek, process::Command};

/// Check the whole snapshot with the browser's fixed-point township resolver.
/// Addresses with an unusable point still belong in the searchable inventory.
pub fn district_mismatches(rows: &[Value]) -> Result<Vec<usize>> {
    let points: Vec<_> = rows
        .iter()
        .map(|row| (&row["district"], &row["lat"], &row["lon"]))
        .collect();
    let mut input = tempfile::tempfile()?;
    serde_json::to_writer(&mut input, &points)?;
    input.rewind()?;
    // Cargo runs unit tests in the package directory. The CLI always reads the
    // registry and geometry from the working checkout, including portable builds.
    let script = if cfg!(test) {
        "src/check-clothing-points.mjs"
    } else {
        "crates/trash-data/src/check-clothing-points.mjs"
    };
    let output = Command::new("node")
        .arg(script)
        .stdin(input)
        .output()
        .context("running Node to check clothing-bin coordinates")?;
    ensure!(
        output.status.success(),
        "clothing-bin boundary lookup failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).context("invalid clothing-bin boundary result")
}
