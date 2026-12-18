# Prepare images for publication

Use this local workflow after [cropping](image-cropping.md) and before adding a photograph to the blog. Keep the original outside Hugo's content and static directories. Hugo may publish unreferenced assets. Move any required credits and licensing information into the post first.

## Setup and use

Follow the [development setup](deployment.md) and run `mise install`. Installation downloads tools. Once installed, processing uses local executables and files only. No image service or npm package is required.

```sh
mise run image:prepare -- ~/Pictures/IMG_1234.HEIC content/posts/my-post/tea.webp
mise run image:prepare -- "photos/tea counter.jpg" counter.webp
mise run image:prepare -- cropped.png final.webp
mise run image:prepare -- --help
```

Provide one HEVC still image in a HEIC or HEIF container, a JPEG, or a static PNG. Use a matching filename extension. The destination must be a new WebP in an existing directory on a filesystem supporting hard links. Use a different name to regenerate an image. Animated PNGs and CMYK images are unsupported.

The task works on a private temporary copy, selects the primary HEIC image and applies orientation before removing metadata. It does not resize or crop. A quarter turn exchanges width and height. Only verified bytes enter the destination directory. The final link operation refuses to overwrite an existing file, including a symlink. A nonzero exit indicates failure. After an abrupt termination, check the system temporary directory for private `prepare-image-*` workspaces before sharing the machine.

## Publication sources

Commit the verified Q95 WebP to Git LFS. Method 6 favors compression efficiency over speed. Use `featuredImage: "featured-image.webp"` or `featuredImagePreview: "preview.webp"` in front matter and `{{< image src="tea.webp" alt="Tea leaves" >}}` inline. Hugo can generate Q75 responsive WebP copies at 800, 1200 and 1600 pixels. Use `optimise=false` on the shortcode to skip these copies. Keep lossless PNG where appropriate for screenshots and diagrams.

## Toolchain

Keep exact versions in `mise.toml` and `mise.lock`. The [mise registry](https://mise.jdx.dev/registry.html) and [Conda backend](https://mise.jdx.dev/dev-tools/backends/conda.html) describe backend selection and dependency resolution.

- Node.js runs the CLI, checks the WebP chunk allowlist and compares metadata against the source.
- [ImageMagick](https://imagemagick.org/command-line-options/) from Conda decodes images and writes the full-resolution [lossy WebP](https://imagemagick.org/webp/) directly with `-quality 95 -define webp:method=6`. Its libheif delegate handles container transforms and uses libde265 for HEVC. The [pinned reader](https://github.com/ImageMagick/ImageMagick/blob/7.1.2-31/coders/heic.c) reads the primary item first. Recheck this behavior against the [format defines](https://imagemagick.org/defines/) when upgrading.
- [ExifTool](https://exiftool.org/) from Conda reads source fields, writes a fresh EXIF directory with `-api NoMandatory=1`, restores ICC bytes and validates the finished WebP with `-validate`. Grouped JSON output preserves leading zeros and exposes duplicate tags. No complete source EXIF block is copied.

## Retention policy

Only these [EXIF fields](https://exiftool.org/TagNames/EXIF.html) are copied from the capture directory.

| Event | Local time | Fraction | UTC offset |
| --- | --- | --- | --- |
| Capture | DateTimeOriginal | SubSecTimeOriginal | OffsetTimeOriginal |
| Digitization | CreateDate | SubSecTimeDigitized | OffsetTimeDigitized |

The task compares strings, including leading and trailing fractional zeros. Missing fields stay absent. It does not infer times from filesystem properties, XMP or container dates. Duplicate or unsupported values fail verification.

The [WebP container](https://developers.google.com/speed/webp/docs/riff_container) must contain a single lossy VP8 image. The verifier allows only the necessary extended header, optional alpha, a byte-identical compatible RGB ICC profile and fresh EXIF containing the selected times. It rejects unknown or duplicate chunks, invalid padding, unexpected feature flags and trailing data. This excludes GPS, camera and owner fields, serial numbers, MakerNotes, identifiers, XMP, IPTC, comments, thumbnails, editing history and software tags outside the retained color profile.

## Check the result

Inspect the summary, open the WebP and check orientation, color and transparency next to the source. Inspect metadata locally if needed.

```sh
mise exec -- magick identify final.webp
mise exec -- exiftool -config '' -a -u -G1 -s final.webp
mise run test:image
```

The task checks RIFF structure, timestamp values, profile bytes and dimensions. It compares compressed image and alpha payloads and decoded pixel signatures before and after metadata restoration. WebP has no PNG-style chunk checksums. Run the synthetic regression suite on Linux x64 and macOS ARM64 when updating tools. It generates actual HEVC input. A listed HEIC delegate alone does not establish decoder support.

- For missing tools, run `mise install` and inspect `mise which magick` and `mise which exiftool`. Avoid relying on system binaries.
- For decode failures, check `mise exec -- magick -version`, the source extension and the actual file. Run `git lfs pull` for unresolved repository assets.
- For a metadata or pixel mismatch, retain the source, inspect it locally and investigate before publishing. Do not publish a temporary file or paste private metadata dumps into issues.
- For a blog post, check Git LFS tracking, inspect the local preview and check any generated derivatives separately. See the [attachment review policy](agents/attachment-metadata-review.md).

## Privacy and quality limits

- Lossless compression preserves the full-resolution [lossy WebP](https://imagemagick.org/webp/) directly with `-quality 95 -define webp:method=6` samples. It cannot restore earlier compression losses. HDR gain maps, depth maps and other auxiliary images are discarded. SDR fallback uses the decoded base image without dedicated tone mapping. High bit depth does not guarantee HDR reproduction. Check for brightness, gamut and contrast changes, particularly on unprofiled HEIC images.
- ICC profiles can contain identifying text and manufacturer or device information. They are retained intact. Inspect the profile before publishing. Capture times and offsets may also disclose routines or locations.
- Embedded metadata checks do not sanitize filenames, filesystem permissions or timestamps, Git history, backups or earlier publications. ExifTool System and Composite entries do not by themselves indicate stored image tags.
- Faces, reflections, landmarks, documents, hidden pixel data and sensor fingerprints may identify people, locations or cameras. This workflow does not guarantee anonymity.
