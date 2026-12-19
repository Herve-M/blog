# Image cropping

When cropping images for a post, consider where each image will appear and what it needs to show. Keep the subject and any relevant text or details intact, with enough margin around the edges. Choose the aspect ratio for the composition and the intended article or preview layout; avoid cutting off objects just to enforce a uniform ratio. Check the result visually, including at a size suitable for the blog.

Work from the actual image, not a Git LFS pointer. Preserve the original and save a separate crop unless the task explicitly calls for replacing it. Use a descriptive filename such as `-v2` when appropriate, and update only the post references requested. Respect any images the task excludes.

## Image quality and metadata

- Crop without resampling when a pixel-exact crop meets the task. Crop from the original and use a lossless working file before the single final Q95 WebP encode. PNG encoding is lossless, but cropping reduces image dimensions. If resizing or converting formats is necessary, choose settings appropriate for the intended display and check the result.
- Inspect the source's color information and verify it in the output. Preserve applicable ICC profiles and format-specific color information, such as PNG chromaticity and gamma, so the image retains its intended appearance. Do not assume an image contains an ICC profile or that an image library automatically preserves metadata.
- Check orientation before choosing crop coordinates. Preserve or normalize orientation consistently with the actual pixel data; do not blindly copy orientation metadata after rotating pixels. Update or omit metadata such as embedded thumbnails or dimensions if it would describe the original rather than the crop.
- Inspect other embedded metadata before publication. Record required attribution and licensing in the post before [preparing the final image](image-preparation.md). The preparation task removes embedded credits and location, identity, and device fields outside its allowlist. Follow the [attachment metadata privacy policy](agents/attachment-metadata-review.md) for what may constitute a privacy exposure.

## Verify

Compare the source and output dimensions, color metadata, and other relevant embedded metadata with tools that support the image format. For a lossless crop, verify that the retained pixels match the corresponding source region. Confirm that updated image paths resolve, and inspect affected pages in the local preview. Report missing tools, assets, or preview coverage rather than assuming the checks passed.
