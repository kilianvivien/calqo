//! On-device photo analysis with Apple's Vision framework: subject cutouts
//! (macOS 14 or later), and faces and salient objects for focal points. Images
//! arrive as raw bytes and never leave the Mac.

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};

const MAX_IMAGE: usize = 64 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Subjects {
    count: u32,
    /// A small label map, row by row: 0 is background, n is subject n.
    width: usize,
    height: usize,
    labels: Vec<u8>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
pub struct FocalPoint {
    x: f64,
    y: f64,
}

/// A normalised rectangle with its origin at the bottom left, as Vision
/// reports them.
#[derive(Clone, Copy)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct Region {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// The centre of everything worth keeping, measured from the top left.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn focal_point(regions: &[Region]) -> Option<FocalPoint> {
    let largest = regions
        .iter()
        .map(|r| r.w * r.h)
        .fold(0.0_f64, f64::max);
    // Ignore bystanders far smaller than the main face.
    let main: Vec<_> = regions
        .iter()
        .filter(|r| r.w * r.h >= largest * 0.25 && r.w * r.h > 0.0)
        .collect();
    let left = main.iter().map(|r| r.x).reduce(f64::min)?;
    let right = main.iter().map(|r| r.x + r.w).reduce(f64::max)?;
    let bottom = main.iter().map(|r| r.y).reduce(f64::min)?;
    let top = main.iter().map(|r| r.y + r.h).reduce(f64::max)?;
    Some(FocalPoint {
        x: ((left + right) / 2.0).clamp(0.0, 1.0),
        y: (1.0 - (top + bottom) / 2.0).clamp(0.0, 1.0),
    })
}

/// White pixels whose alpha is the mask, the format the editor's cutouts use.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn encode_mask(width: usize, height: usize, alpha: &[u8]) -> Result<Vec<u8>, String> {
    if alpha.len() != width * height {
        return Err("Unexpected mask size".into());
    }
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width as u32, height as u32);
    encoder.set_color(png::ColorType::GrayscaleAlpha);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    let pixels: Vec<u8> = alpha.iter().flat_map(|&a| [255, a]).collect();
    writer.write_image_data(&pixels).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(out)
}

fn image(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) if !bytes.is_empty() && bytes.len() <= MAX_IMAGE => {
            Ok(bytes.clone())
        }
        _ => Err("Unsupported image".into()),
    }
}

/// `x-instances: 1,3` picks subjects; empty means all of them.
fn instances(request: &Request<'_>) -> Vec<usize> {
    request
        .headers()
        .get("x-instances")
        .and_then(|value| value.to_str().ok())
        .map(parse_instances)
        .unwrap_or_default()
}

fn parse_instances(value: &str) -> Vec<usize> {
    value
        .split(',')
        .filter_map(|n| n.trim().parse().ok())
        .filter(|&n| (1..=255).contains(&n))
        .collect()
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{FocalPoint, Region, Subjects};
    use objc2::{rc::Retained, runtime::AnyClass, AnyThread};
    use objc2_core_video::{
        kCVPixelFormatType_OneComponent32Float, kCVPixelFormatType_OneComponent8, CVPixelBuffer,
        CVPixelBufferGetBaseAddress, CVPixelBufferGetBytesPerRow, CVPixelBufferGetHeight,
        CVPixelBufferGetPixelFormatType, CVPixelBufferGetWidth, CVPixelBufferLockBaseAddress,
        CVPixelBufferLockFlags, CVPixelBufferUnlockBaseAddress,
    };
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSIndexSet, NSMutableIndexSet};
    use objc2_vision::{
        VNDetectFaceRectanglesRequest, VNGenerateAttentionBasedSaliencyImageRequest,
        VNGenerateForegroundInstanceMaskRequest, VNImageRequestHandler,
        VNInstanceMaskObservation, VNRequest,
    };

    pub fn available() -> bool {
        AnyClass::get(c"VNGenerateForegroundInstanceMaskRequest").is_some()
    }

    fn handler(bytes: &[u8]) -> Retained<VNImageRequestHandler> {
        VNImageRequestHandler::initWithData_options(
            VNImageRequestHandler::alloc(),
            &NSData::with_bytes(bytes),
            &NSDictionary::new(),
        )
    }

    /// Copy a one-channel buffer to tightly packed bytes.
    fn copy(buffer: &CVPixelBuffer) -> Result<(usize, usize, Vec<u8>), String> {
        // SAFETY: the buffer stays locked while its memory is read, and every
        // read is inside the row length CoreVideo reports.
        unsafe {
            if CVPixelBufferLockBaseAddress(buffer, CVPixelBufferLockFlags::ReadOnly) != 0 {
                return Err("Could not read the mask".into());
            }
            let width = CVPixelBufferGetWidth(buffer);
            let height = CVPixelBufferGetHeight(buffer);
            let stride = CVPixelBufferGetBytesPerRow(buffer);
            let base = CVPixelBufferGetBaseAddress(buffer).cast::<u8>().cast_const();
            let format = CVPixelBufferGetPixelFormatType(buffer);
            let mut out = Vec::with_capacity(width * height);
            let supported = !base.is_null()
                && (format == kCVPixelFormatType_OneComponent8
                    || format == kCVPixelFormatType_OneComponent32Float);
            if supported {
                for row in 0..height {
                    let line = base.add(row * stride);
                    if format == kCVPixelFormatType_OneComponent8 {
                        out.extend_from_slice(std::slice::from_raw_parts(line, width));
                    } else {
                        let values = std::slice::from_raw_parts(line.cast::<f32>(), width);
                        out.extend(
                            values
                                .iter()
                                .map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8),
                        );
                    }
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer, CVPixelBufferLockFlags::ReadOnly);
            if supported {
                Ok((width, height, out))
            } else {
                Err("Unexpected mask format".into())
            }
        }
    }

    type Found = (
        Retained<VNImageRequestHandler>,
        Option<Retained<VNInstanceMaskObservation>>,
    );

    fn find(bytes: &[u8]) -> Result<Found, String> {
        if !available() {
            return Err("unsupported".into());
        }
        let handler = handler(bytes);
        // SAFETY: the class exists (checked above) and requests are plain objects.
        let request = unsafe { VNGenerateForegroundInstanceMaskRequest::new() };
        let requests = NSArray::from_slice(&[AsRef::<VNRequest>::as_ref(&*request)]);
        handler
            .performRequests_error(&requests)
            .map_err(|e| e.localizedDescription().to_string())?;
        let found = unsafe { request.results() }.and_then(|results| results.firstObject());
        Ok((handler, found))
    }

    pub fn subjects(bytes: &[u8]) -> Result<Subjects, String> {
        let (_, found) = find(bytes)?;
        let Some(found) = found else {
            return Ok(Subjects {
                count: 0,
                width: 0,
                height: 0,
                labels: Vec::new(),
            });
        };
        let (width, height, labels) = {
            let map = unsafe { found.instanceMask() };
            copy(&map)?
        };
        Ok(Subjects {
            count: unsafe { found.allInstances() }.count() as u32,
            width,
            height,
            labels,
        })
    }

    pub fn mask(bytes: &[u8], picked: &[usize]) -> Result<Vec<u8>, String> {
        let (handler, found) = find(bytes)?;
        let found = found.ok_or("noSubject")?;
        let all: Retained<NSIndexSet> = unsafe { found.allInstances() };
        let chosen = NSMutableIndexSet::new();
        for &index in picked {
            if all.containsIndex(index) {
                chosen.addIndex(index);
            }
        }
        let wanted: &NSIndexSet = if chosen.count() > 0 { &chosen } else { &all };
        let buffer = unsafe {
            found.generateScaledMaskForImageForInstances_fromRequestHandler_error(wanted, &handler)
        }
        .map_err(|e| e.localizedDescription().to_string())?;
        let (width, height, alpha) = copy(&buffer)?;
        super::encode_mask(width, height, &alpha)
    }

    pub fn focal_point(bytes: &[u8]) -> Result<Option<FocalPoint>, String> {
        let handler = handler(bytes);
        let faces = unsafe { VNDetectFaceRectanglesRequest::new() };
        let salient = unsafe { VNGenerateAttentionBasedSaliencyImageRequest::new() };
        let requests = NSArray::from_slice(&[
            AsRef::<VNRequest>::as_ref(&*faces),
            AsRef::<VNRequest>::as_ref(&*salient),
        ]);
        handler
            .performRequests_error(&requests)
            .map_err(|e| e.localizedDescription().to_string())?;
        let region = |rect: objc2_foundation::NSRect| Region {
            x: rect.origin.x,
            y: rect.origin.y,
            w: rect.size.width,
            h: rect.size.height,
        };
        let faces: Vec<_> = unsafe { faces.results() }
            .map(|all| all.iter().map(|f| region(unsafe { f.boundingBox() })).collect())
            .unwrap_or_default();
        if !faces.is_empty() {
            return Ok(super::focal_point(&faces));
        }
        let objects: Vec<_> = unsafe { salient.results() }
            .and_then(|all| all.firstObject())
            .and_then(|map| unsafe { map.salientObjects() })
            .map(|all| all.iter().map(|o| region(unsafe { o.boundingBox() })).collect())
            .unwrap_or_default();
        Ok(super::focal_point(&objects))
    }
}

/// Whether this Mac can separate subjects (macOS 14 or later).
#[tauri::command]
pub fn vision_available() -> bool {
    #[cfg(target_os = "macos")]
    return mac::available();
    #[cfg(not(target_os = "macos"))]
    false
}

#[tauri::command(async)]
pub fn vision_subjects(request: Request<'_>) -> Result<Subjects, String> {
    let bytes = image(&request)?;
    #[cfg(target_os = "macos")]
    return mac::subjects(&bytes);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bytes;
        Err("unsupported".into())
    }
}

#[tauri::command(async)]
pub fn vision_subject_mask(request: Request<'_>) -> Result<Response, String> {
    let bytes = image(&request)?;
    let picked = instances(&request);
    #[cfg(target_os = "macos")]
    return mac::mask(&bytes, &picked).map(Response::new);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (bytes, picked);
        Err("unsupported".into())
    }
}

#[tauri::command(async)]
pub fn vision_focal_point(request: Request<'_>) -> Result<Option<FocalPoint>, String> {
    let bytes = image(&request)?;
    #[cfg(target_os = "macos")]
    return mac::focal_point(&bytes);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bytes;
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centers_on_the_main_faces() {
        let face = |x, y, w| Region { x, y, w, h: w };
        assert_eq!(focal_point(&[]), None);
        // Top right in Vision's bottom-left space is a small y in ours.
        let point = focal_point(&[face(0.7, 0.7, 0.2)]).unwrap();
        assert!((point.x - 0.8).abs() < 1e-9 && (point.y - 0.2).abs() < 1e-9);
        // Two people of similar size share the frame; a bystander does not count.
        let point =
            focal_point(&[face(0.1, 0.4, 0.2), face(0.7, 0.4, 0.2), face(0.0, 0.0, 0.02)]).unwrap();
        assert!((point.x - 0.5).abs() < 1e-9 && (point.y - 0.5).abs() < 1e-9);
    }

    #[test]
    fn encodes_the_mask_as_alpha() {
        let bytes = encode_mask(2, 1, &[0, 200]).unwrap();
        let mut reader = png::Decoder::new(std::io::Cursor::new(bytes)).read_info().unwrap();
        let mut out = vec![0; 4];
        reader.next_frame(&mut out).unwrap();
        assert_eq!(out, [255, 0, 255, 200]);
        assert!(encode_mask(2, 2, &[0]).is_err());
    }

    #[test]
    fn parses_picked_subjects() {
        assert_eq!(parse_instances("1, 3,x,0,900"), [1, 3]);
        assert!(parse_instances("").is_empty());
    }
}
