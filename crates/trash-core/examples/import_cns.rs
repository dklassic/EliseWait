//! Offline converter for extracted, checksum-verified CNS archives; see data/search/CNS.md.
use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    error::Error,
    fs,
    io::{self, Write},
    path::Path,
};
use trash_core::Syllable;

fn rows(path: &Path) -> Result<Vec<(String, String)>, Box<dyn Error>> {
    fs::read_to_string(path)?
        .trim_start_matches('\u{feff}')
        .lines()
        .map(|line| {
            let (id, value) = line.split_once('\t').ok_or("missing tab in CNS record")?;
            Ok((id.to_owned(), value.trim().to_owned()))
        })
        .collect()
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if args.len() != 2 {
        return Err("Usage: import_cns MAPPING_DIRECTORY/Unicode PROPERTIES_DIRECTORY/CNS_phonetic.txt > cns-readings.bin".into());
    }
    let mut mapping = BTreeMap::<String, BTreeSet<u32>>::new();
    for file in fs::read_dir(&args[0])? {
        let path = file?.path();
        if !path
            .file_name()
            .and_then(|v| v.to_str())
            .is_some_and(|s| s.starts_with("CNS2UNICODE_") && s.ends_with(".txt"))
        {
            continue;
        }
        for (id, hex) in rows(&path)? {
            let cp = u32::from_str_radix(&hex, 16)?;
            if matches!(cp,0x3400..=0x4dbf |0x4e00..=0x9fff|0xf900..=0xfaff|0x20000..=0x2ffff|0x30000..=0x3347f)
            {
                mapping.entry(id).or_default().insert(cp);
            }
        }
    }
    let mut records = BTreeSet::new();
    for (id, reading) in rows(Path::new(&args[1]))? {
        if let Some(points) = mapping.get(&id) {
            let sound = Syllable::parse(&reading)?.bytes();
            records.extend(points.iter().map(|cp| (*cp, sound)));
        }
    }
    if records.is_empty() {
        return Err("the input tables share no Han records".into());
    }
    let mut output = io::BufWriter::new(io::stdout().lock());
    for (cp, sound) in records {
        output.write_all(&cp.to_be_bytes())?;
        output.write_all(&sound)?;
    }
    output.flush()?;
    Ok(())
}
