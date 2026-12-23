use std::{
    collections::BTreeMap,
    net::{IpAddr, Ipv4Addr, SocketAddr},
};

use axum::{body::Bytes, extract::State, http::StatusCode, routing::post, Json, Router};
use document_extraction::{
    extract_pages, extract_pdf as extract_pdf_document, CanonicalOcr, CanonicalOcrResult,
    ExtractionError, PageInput, ReadingDocument,
};
use image_analysis_ocr::OcrPreset;
use serde::Deserialize;

const DEFAULT_ADDRESS: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 3001);

#[derive(Clone)]
struct AppState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExtractRequest {
    pages: Vec<ExtractRequestPage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExtractRequestPage {
    page_number: u32,
    embedded_text: String,
    ocr_text: Option<String>,
}

/// `SPEEDREADER_SERVER_ADDR`, or loopback so that the unauthenticated service is not exposed.
fn listen_address(configured: Option<&str>) -> Result<SocketAddr, String> {
    configured.map_or(Ok(DEFAULT_ADDRESS), |value| {
        value.parse().map_err(|_| {
            format!("SPEEDREADER_SERVER_ADDR must be an IP address and port, got {value:?}")
        })
    })
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let configured = std::env::var("SPEEDREADER_SERVER_ADDR").ok();
    let address = listen_address(configured.as_deref())
        .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidInput, message))?;
    let app = Router::new()
        .route("/extract", post(extract))
        .route("/extract/pdf", post(extract_pdf))
        .with_state(AppState);
    let listener = tokio::net::TcpListener::bind(address).await?;
    axum::serve(listener, app).await
}

async fn extract(
    State(_state): State<AppState>,
    Json(request): Json<ExtractRequest>,
) -> Result<Json<ReadingDocument>, (StatusCode, String)> {
    let ocr = RequestOcr::from_pages(&request.pages);
    extract_pages(
        request.pages.into_iter().map(|page| PageInput {
            page_number: page.page_number,
            embedded_text: page.embedded_text,
        }),
        &ocr,
    )
    .map(Json)
    .map_err(|error| (StatusCode::UNPROCESSABLE_ENTITY, error.to_string()))
}

async fn extract_pdf(
    State(_state): State<AppState>,
    pdf: Bytes,
) -> Result<Json<ReadingDocument>, (StatusCode, String)> {
    extract_pdf_document(&pdf, &UnavailablePdfOcr)
        .map(Json)
        .map_err(|error| (StatusCode::UNPROCESSABLE_ENTITY, error.to_string()))
}

struct RequestOcr(BTreeMap<u32, String>);

impl RequestOcr {
    fn from_pages(pages: &[ExtractRequestPage]) -> Self {
        Self(
            pages
                .iter()
                .filter_map(|page| page.ocr_text.clone().map(|text| (page.page_number, text)))
                .collect(),
        )
    }
}

impl CanonicalOcr for RequestOcr {
    fn recognize_page(&self, page_number: u32) -> Result<CanonicalOcrResult, ExtractionError> {
        self.0
            .get(&page_number)
            .cloned()
            .map(CanonicalOcrResult::Text)
            .ok_or_else(|| ExtractionError::Ocr {
                page_number,
                message: "no canonical OCR result was supplied by the configured adapter".into(),
            })
    }

    fn preset(&self) -> OcrPreset {
        OcrPreset::TrOcrBasePrintedOnnx
    }
}

struct UnavailablePdfOcr;

impl CanonicalOcr for UnavailablePdfOcr {
    fn recognize_page(&self, page_number: u32) -> Result<CanonicalOcrResult, ExtractionError> {
        Err(ExtractionError::Ocr {
            page_number,
            message: "PDF OCR requires a configured page-rendering adapter".into(),
        })
    }

    fn preset(&self) -> OcrPreset {
        OcrPreset::TrOcrBasePrintedOnnx
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn extraction_endpoint_returns_the_reading_document_contract() {
        let Json(document) = extract(
            State(AppState),
            Json(ExtractRequest {
                pages: vec![
                    ExtractRequestPage {
                        page_number: 1,
                        embedded_text: "native text".into(),
                        ocr_text: None,
                    },
                    ExtractRequestPage {
                        page_number: 2,
                        embedded_text: String::new(),
                        ocr_text: Some("scanned text".into()),
                    },
                ],
            }),
        )
        .await
        .unwrap();

        assert_eq!(document.version, 1);
        assert_eq!(document.text, "native text\n\nscanned text");
        assert_eq!(document.pages.len(), 2);
        assert!(document.pages[1].regions[0].ocr.is_some());
        assert_eq!(document.pages[1].source_image_size, None);
    }

    #[test]
    fn listens_on_loopback_unless_an_address_is_configured() {
        assert_eq!(listen_address(None), Ok(DEFAULT_ADDRESS));
        assert_eq!(
            listen_address(Some("0.0.0.0:8080")),
            Ok("0.0.0.0:8080".parse().unwrap())
        );
        assert!(listen_address(Some("3001"))
            .unwrap_err()
            .contains("SPEEDREADER_SERVER_ADDR"));
    }
}
