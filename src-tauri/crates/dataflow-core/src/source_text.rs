//! Decode project files without replacing bytes in identifiers.
use std::path::Path;

pub(crate) fn read_source(path: &Path) -> Result<String, String> {
    let data =
        std::fs::read(path).map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
    let text = decode(data).ok_or_else(|| {
        format!(
            "Could not read {} as text. Save it as UTF-8 or UTF-16 with a byte order mark.",
            path.display()
        )
    })?;
    if text.contains('\r') {
        Ok(text.replace("\r\n", "\n").replace('\r', "\n"))
    } else {
        Ok(text)
    }
}

fn decode(bytes: Vec<u8>) -> Option<String> {
    let text = match bytes.as_slice() {
        [0xff, 0xfe, rest @ ..] => utf16(rest, u16::from_le_bytes)?,
        [0xfe, 0xff, rest @ ..] => utf16(rest, u16::from_be_bytes)?,
        [0xef, 0xbb, 0xbf, rest @ ..] => std::str::from_utf8(rest).ok()?.to_owned(),
        _ => String::from_utf8(bytes).ok()?,
    };
    (!text.contains('\0')).then_some(text)
}

fn utf16(bytes: &[u8], unit: fn([u8; 2]) -> u16) -> Option<String> {
    let (pairs, tail) = bytes.as_chunks::<2>();
    if !tail.is_empty() {
        return None;
    }
    char::decode_utf16(pairs.iter().copied().map(unit))
        .collect::<Result<_, _>>()
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_windows_text_and_surrogate_pairs() {
        let s = "Beløp 💶";
        assert_eq!(decode(s.as_bytes().to_vec()).unwrap(), s);
        let input = format!("\u{feff}{s}");
        assert_eq!(decode(input.as_bytes().to_vec()).unwrap(), s);
        let le = input.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let be = input.encode_utf16().flat_map(u16::to_be_bytes).collect();
        assert_eq!(decode(le).unwrap(), s);
        assert_eq!(decode(be).unwrap(), s);
    }

    #[test]
    fn rejects_binary_truncated_and_unpaired_input() {
        for bytes in [
            vec![0xff],
            vec![0xff, 0xfe, 1],
            vec![0xfe, 0xff, 0xd8, 0],
            vec![65, 0, 66],
        ] {
            assert_eq!(decode(bytes), None);
        }
    }
}
