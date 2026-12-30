// Resume text extraction in Rust, so PDF/DOCX import works in the Tauri webview
// (the old Node pdf-parse/mammoth libraries don't run in a browser). Everything
// stays local and in-process. Returns plain text; the caller stores it.
use std::io::Read;
use std::path::Path;

// Extract plain text from a resume file, dispatching on extension.
pub fn extract_text(path: &str) -> Result<String, String> {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "txt" | "md" => std::fs::read_to_string(path)
            .map(|s| s.trim().to_string())
            .map_err(|e| e.to_string()),
        "pdf" => extract_pdf(path),
        "docx" => extract_docx(path),
        other => Err(format!("Unsupported resume format: .{}", other)),
    }
}

fn extract_pdf(path: &str) -> Result<String, String> {
    // pdf-extract pulls the text layer. Scanned/image-only PDFs have no text
    // layer and will come back empty — surfaced clearly to the user.
    let text = pdf_extract::extract_text(path)
        .map_err(|e| format!("Couldn't read this PDF: {}", e))?;
    let cleaned = normalize_ws(&text);
    if cleaned.is_empty() {
        return Err(
            "This PDF has no extractable text (it may be a scan/image). Paste the text manually or use a .txt/.docx.".into(),
        );
    }
    Ok(cleaned)
}

fn extract_docx(path: &str) -> Result<String, String> {
    // A .docx is a zip; the body text lives in word/document.xml as <w:t>…</w:t>
    // runs, with <w:p> paragraphs. Pull the run text and break on paragraphs.
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("Not a valid .docx: {}", e))?;
    let mut doc = zip
        .by_name("word/document.xml")
        .map_err(|_| "This .docx is missing its document body.".to_string())?;
    let mut xml = String::new();
    doc.read_to_string(&mut xml).map_err(|e| e.to_string())?;
    let text = docx_xml_to_text(&xml);
    let cleaned = normalize_ws(&text);
    if cleaned.is_empty() {
        return Err("Couldn't extract text from this .docx.".into());
    }
    Ok(cleaned)
}

// Turn Word's document.xml into plain text: paragraph breaks from </w:p>, and
// the visible text from <w:t> elements (which may carry xml:space attributes).
fn docx_xml_to_text(xml: &str) -> String {
    let mut out = String::new();
    let bytes = xml.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if xml[i..].starts_with("<w:t") {
            // Advance to the end of the opening tag.
            if let Some(gt) = xml[i..].find('>') {
                let after = i + gt + 1;
                // Self-closing <w:t/> has no content.
                if bytes[i + gt - 1] == b'/' {
                    i = after;
                    continue;
                }
                if let Some(close) = xml[after..].find("</w:t>") {
                    out.push_str(&unescape_xml(&xml[after..after + close]));
                    i = after + close + "</w:t>".len();
                    continue;
                }
            }
            i += 1;
        } else if xml[i..].starts_with("</w:p>") {
            out.push('\n');
            i += "</w:p>".len();
        } else if xml[i..].starts_with("<w:tab") {
            out.push('\t');
            i += "<w:tab".len();
        } else if xml[i..].starts_with("<w:br") {
            out.push('\n');
            i += "<w:br".len();
        } else {
            i += 1;
        }
    }
    out
}

fn unescape_xml(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

// Collapse runs of blank space while preserving line breaks between paragraphs.
fn normalize_ws(s: &str) -> String {
    s.lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn docx_xml_extracts_paragraph_text() {
        let xml = r#"<w:document><w:body>
          <w:p><w:r><w:t>Jane Doe</w:t></w:r></w:p>
          <w:p><w:r><w:t xml:space="preserve">Senior Engineer </w:t></w:r><w:r><w:t>at Acme</w:t></w:r></w:p>
          <w:p><w:r><w:t>Built &amp; shipped things</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let text = normalize_ws(&docx_xml_to_text(xml));
        assert!(text.contains("Jane Doe"));
        assert!(text.contains("Senior Engineer at Acme"));
        assert!(text.contains("Built & shipped things"));
        // Paragraphs become separate lines.
        assert_eq!(text.lines().count(), 3);
    }

    #[test]
    fn unsupported_extension_errors() {
        assert!(extract_text("resume.rtf").is_err());
    }

    // Extracts a REAL .docx from JOBWELL_TEST_DOCX (set by the dev script), to
    // prove the zip->text path works on an actual file. Ignored by default.
    #[test]
    #[ignore]
    fn extracts_real_docx() {
        let path = std::env::var("JOBWELL_TEST_DOCX").expect("set JOBWELL_TEST_DOCX");
        let text = extract_text(&path).unwrap();
        assert!(text.contains("Ada Lovelace"));
        assert!(text.contains("Senior Software Engineer at Analytical Engines"));
        assert!(text.contains("Built & shipped data pipelines in Rust."));
    }
}
