package com.pickmeup.assistant;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.ImageDecoder;
import android.graphics.Paint;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Parcelable;
import android.provider.OpenableColumns;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 隐私优先的本地离线 OCR 插件：
 * 1. 不申请任何相册/图库全局读取权限，仅通过 Android 系统照片选择器或系统分享接收用户主动导入的图片；
 * 2. 对导入图片执行方向校正、智能分辨率归一化、暗色模式自适应反相与长截图重叠切片，再通过离线 PP-OCRv4 (ONNX Runtime) 识别；
 * 3. 输出按视觉阅读顺序重建的文本以及带坐标/行高的结构化行数据，供前端二维布局聚类与精准提取。
 */
@CapacitorPlugin(name = "OcrReader")
public class OcrPlugin extends Plugin {
    private static final String OCR_TEMP_DIR_NAME = "ocr_temp";
    private static final int MAX_PICK_IMAGES = 12;
    private static final int THUMBNAIL_SIZE_PX = 320;
    private static final int THUMBNAIL_QUALITY = 76;
    private static final int PREVIEW_SIZE_PX = 1080;
    private static final int PREVIEW_QUALITY = 84;
    private static final int OCR_TARGET_MAX_WIDTH = 1440;
    private static final int OCR_TARGET_MIN_WIDTH = 1200;
    private static final int OCR_MAX_TOTAL_HEIGHT = 9600;
    private static final int OCR_TILE_HEIGHT = 1600;
    private static final int OCR_TILE_OVERLAP = 320;
    private static final int OCR_TILE_TRIGGER_HEIGHT = 2800;
    private static final float OCR_TILE_TRIGGER_ASPECT = 2.55f;
    private static final int OCR_SEAM_EDGE_MARGIN = 10;
    private static final int OCR_BORDER_PADDING = 28;
    private static final long TEMP_FILE_TTL_MS = 24L * 60L * 60L * 1000L;

    private final ExecutorService workerExecutor = Executors.newSingleThreadExecutor();
    private final Object recognizerLock = new Object();
    private final Object pickLock = new Object();
    private final Object shareStateLock = new Object();

    private PpOcrEngine ocrEngine;
    private ActivityResultLauncher<PickVisualMediaRequest> pickImagesLauncher;
    private PluginCall pendingPickCall;
    private int pendingPickLimit = MAX_PICK_IMAGES;

    private final List<JSObject> pendingShareBatches = new ArrayList<>();

    private static final class RecognizedLine {
        final String text;
        final int left;
        final int top;
        final int right;
        final int bottom;
        final float confidence;

        RecognizedLine(String text, int left, int top, int right, int bottom, float confidence) {
            this.text = text;
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
            this.confidence = confidence;
        }

        int width() {
            return Math.max(1, right - left);
        }

        int height() {
            return Math.max(1, bottom - top);
        }

        float centerY() {
            return (top + bottom) * 0.5f;
        }
    }

    @Override
    public void load() {
        super.load();
        pickImagesLauncher = getActivity().registerForActivityResult(
            new ActivityResultContracts.PickMultipleVisualMedia(MAX_PICK_IMAGES),
            this::handlePhotoPickerResult
        );
        cleanupStaleTempFiles();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (recognizerLock) {
            if (ocrEngine != null) {
                ocrEngine.close();
                ocrEngine = null;
            }
        }
        synchronized (pickLock) {
            if (pendingPickCall != null) {
                pendingPickCall.reject("页面已关闭");
                pendingPickCall = null;
            }
        }
        workerExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    /**
     * 通过系统照片选择器让用户主动挑选 1~N 张图片（无需任何图库权限）。
     * 若当前设备不支持 Photo Picker，自动回退到系统文档选择器（同样零权限）。
     */
    @PluginMethod
    public void pickImages(PluginCall call) {
        int requestedLimit = call.getInt("maxItems", MAX_PICK_IMAGES);
        int maxItems = Math.max(1, Math.min(MAX_PICK_IMAGES, requestedLimit));
        boolean preferDocument = Boolean.TRUE.equals(call.getBoolean("useDocumentPicker", false));

        if (preferDocument) {
            launchDocumentPicker(call, maxItems);
            return;
        }

        synchronized (pickLock) {
            if (pendingPickCall != null) {
                call.reject("当前正在选择图片，请稍候");
                return;
            }
            pendingPickCall = call;
            pendingPickLimit = maxItems;
        }

        getActivity().runOnUiThread(() -> {
            try {
                PickVisualMediaRequest request = new PickVisualMediaRequest.Builder()
                    .setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE)
                    .build();
                pickImagesLauncher.launch(request);
            } catch (Exception ignored) {
                PluginCall fallbackCall;
                synchronized (pickLock) {
                    fallbackCall = pendingPickCall;
                    pendingPickCall = null;
                }
                if (fallbackCall != null) {
                    launchDocumentPicker(fallbackCall, maxItems);
                }
            }
        });
    }

    private void launchDocumentPicker(PluginCall call, int maxItems) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, maxItems > 1);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickDocumentImagesResult");
    }

    private void handlePhotoPickerResult(List<Uri> uris) {
        PluginCall call;
        int limit;
        synchronized (pickLock) {
            call = pendingPickCall;
            limit = pendingPickLimit;
            pendingPickCall = null;
        }
        if (call == null) {
            return;
        }
        if (uris == null || uris.isEmpty()) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            cancelled.put("images", new JSArray());
            call.resolve(cancelled);
            return;
        }

        List<Uri> boundedUris = uris.size() > limit ? new ArrayList<>(uris.subList(0, limit)) : new ArrayList<>(uris);
        resolvePickedUrisAsync(call, boundedUris, "pick");
    }

    @ActivityCallback
    private void handlePickDocumentImagesResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            cancelled.put("images", new JSArray());
            call.resolve(cancelled);
            return;
        }

        List<Uri> pickedUris = new ArrayList<>();
        ClipData clipData = data.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            int count = Math.min(clipData.getItemCount(), MAX_PICK_IMAGES);
            for (int i = 0; i < count; i++) {
                Uri uri = clipData.getItemAt(i).getUri();
                if (uri != null) {
                    pickedUris.add(uri);
                }
            }
        } else if (data.getData() != null) {
            pickedUris.add(data.getData());
        }

        if (pickedUris.isEmpty()) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            cancelled.put("images", new JSArray());
            call.resolve(cancelled);
            return;
        }

        resolvePickedUrisAsync(call, pickedUris, "doc");
    }

    private void resolvePickedUrisAsync(PluginCall call, List<Uri> sourceUris, String prefix) {
        workerExecutor.execute(() -> {
            List<JSObject> preparedImages = new ArrayList<>();
            for (int i = 0; i < sourceUris.size(); i++) {
                JSObject item = prepareImportedImageItem(sourceUris.get(i), prefix, i, false);
                if (item != null) {
                    preparedImages.add(item);
                }
            }
            JSObject response = new JSObject();
            response.put("cancelled", preparedImages.isEmpty());
            response.put("images", new JSArray(preparedImages));
            call.resolve(response);
        });
    }

    @PluginMethod
    public void getImagePreview(PluginCall call) {
        String uriString = call.getString("uri", "");
        if (uriString == null || uriString.trim().isEmpty()) {
            call.reject("缺少图片地址");
            return;
        }
        final Uri imageUri = Uri.parse(uriString.trim());
        workerExecutor.execute(() -> {
            String preview = createBase64JpegFromUri(imageUri, PREVIEW_SIZE_PX, PREVIEW_QUALITY);
            if (preview == null || preview.isEmpty()) {
                call.reject("无法加载原图预览");
                return;
            }
            JSObject result = new JSObject();
            result.put("dataUrl", preview);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void recognizeImage(PluginCall call) {
        String uriString = call.getString("uri", "");
        if (uriString == null || uriString.trim().isEmpty()) {
            call.reject("缺少图片地址");
            return;
        }

        final Uri imageUri = Uri.parse(uriString.trim());
        workerExecutor.execute(() -> {
            Bitmap sourceBitmap = null;
            try {
                sourceBitmap = decodeNormalizedBitmapForOcr(imageUri);
                if (sourceBitmap == null) {
                    call.reject("无法读取图片内容");
                    return;
                }

                int imgWidth = sourceBitmap.getWidth();
                int imgHeight = sourceBitmap.getHeight();
                PpOcrEngine engine = getOrCreateOcrEngine();
                List<RecognizedLine> rawLines = runEnhancedOcr(sourceBitmap, engine);
                List<RecognizedLine> orderedLines = orderLinesWithColumnAwareness(rawLines, imgWidth, imgHeight);

                StringBuilder textBuilder = new StringBuilder();
                JSArray linesArray = new JSArray();
                for (int i = 0; i < orderedLines.size(); i++) {
                    RecognizedLine line = orderedLines.get(i);
                    if (i > 0) {
                        textBuilder.append('\n');
                    }
                    textBuilder.append(line.text);

                    JSObject lineObj = new JSObject();
                    lineObj.put("text", line.text);
                    lineObj.put("left", line.left);
                    lineObj.put("top", line.top);
                    lineObj.put("right", line.right);
                    lineObj.put("bottom", line.bottom);
                    lineObj.put("height", line.height());
                    lineObj.put("confidence", line.confidence);
                    linesArray.put(lineObj);
                }

                JSObject result = new JSObject();
                result.put("text", textBuilder.toString());
                result.put("blockCount", orderedLines.size());
                result.put("imageWidth", imgWidth);
                result.put("imageHeight", imgHeight);
                result.put("lines", linesArray);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("本地 OCR 识别失败: " + (e.getMessage() != null ? e.getMessage() : "未知错误"));
            } finally {
                if (sourceBitmap != null && !sourceBitmap.isRecycled()) {
                    sourceBitmap.recycle();
                }
            }
        });
    }

    @PluginMethod
    public void consumePendingShares(PluginCall call) {
        List<JSObject> snapshot;
        synchronized (shareStateLock) {
            snapshot = new ArrayList<>(pendingShareBatches);
            pendingShareBatches.clear();
        }
        JSObject result = new JSObject();
        result.put("batches", new JSArray(snapshot));
        call.resolve(result);
    }

    @PluginMethod
    public void cleanupTempFiles(PluginCall call) {
        JSArray urisArray = call.getArray("uris");
        int cleaned = 0;
        if (urisArray != null) {
            for (int i = 0; i < urisArray.length(); i++) {
                String raw = urisArray.optString(i, "");
                if (raw != null && !raw.trim().isEmpty()) {
                    Uri uri = Uri.parse(raw.trim());
                    if ("file".equalsIgnoreCase(uri.getScheme()) && deleteOwnedTempFile(uri)) {
                        cleaned += 1;
                    }
                }
            }
        }
        JSObject result = new JSObject();
        result.put("cleaned", cleaned);
        call.resolve(result);
    }

    public void handleShareIntent(Intent intent) {
        if (intent == null || intent.getBooleanExtra("pickmeup_share_handled", false)) {
            return;
        }
        String action = intent.getAction();
        String type = intent.getType();
        if (type == null || (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action))) {
            return;
        }
        intent.putExtra("pickmeup_share_handled", true);

        if (Intent.ACTION_SEND.equals(action) && type.startsWith("text/")) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                JSObject payload = new JSObject();
                payload.put("batchId", UUID.randomUUID().toString());
                payload.put("kind", "text");
                payload.put("text", sharedText.trim());
                payload.put("images", new JSArray());
                enqueueAndEmitShare(payload);
            }
            return;
        }

        if (!type.startsWith("image/")) {
            return;
        }

        List<Uri> sharedUris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri single = getParcelableExtraCompat(intent, Intent.EXTRA_STREAM, Uri.class);
            if (single != null) {
                sharedUris.add(single);
            }
        } else {
            ArrayList<Uri> multiple = getParcelableArrayListExtraCompat(intent, Intent.EXTRA_STREAM, Uri.class);
            if (multiple != null) {
                int limit = Math.min(multiple.size(), MAX_PICK_IMAGES);
                for (int i = 0; i < limit; i++) {
                    Uri uri = multiple.get(i);
                    if (uri != null) {
                        sharedUris.add(uri);
                    }
                }
            }
        }

        if (sharedUris.isEmpty()) {
            return;
        }

        workerExecutor.execute(() -> {
            List<JSObject> preparedImages = new ArrayList<>();
            for (int i = 0; i < sharedUris.size(); i++) {
                JSObject item = prepareImportedImageItem(sharedUris.get(i), "share", i, true);
                if (item != null) {
                    preparedImages.add(item);
                }
            }
            if (preparedImages.isEmpty()) {
                return;
            }
            JSObject payload = new JSObject();
            payload.put("batchId", UUID.randomUUID().toString());
            payload.put("kind", "images");
            payload.put("images", new JSArray(preparedImages));
            enqueueAndEmitShare(payload);
        });
    }

    private void enqueueAndEmitShare(JSObject payload) {
        synchronized (shareStateLock) {
            pendingShareBatches.add(payload);
        }
        notifyListeners("shareReceived", payload);
    }

    private JSObject prepareImportedImageItem(Uri sourceUri, String prefix, int index, boolean isShared) {
        try {
            File tempDir = getOcrTempDir();
            if (!tempDir.exists() && !tempDir.mkdirs()) {
                return null;
            }
            String displayName = queryDisplayName(sourceUri);
            File tempFile = new File(
                tempDir,
                prefix + "_" + System.currentTimeMillis() + "_" + index + ".img"
            );
            copyUriToFile(sourceUri, tempFile);
            if (!tempFile.exists() || tempFile.length() == 0L) {
                deleteTempFileQuietly(tempFile);
                return null;
            }

            Uri tempFileUri = Uri.fromFile(tempFile);
            String thumbnail = createBase64JpegFromUri(tempFileUri, THUMBNAIL_SIZE_PX, THUMBNAIL_QUALITY);

            JSObject obj = new JSObject();
            obj.put("id", prefix + "-" + System.currentTimeMillis() + "-" + index);
            obj.put("uri", tempFileUri.toString());
            obj.put("tempUri", tempFileUri.toString());
            obj.put("name", displayName);
            obj.put("dateAdded", System.currentTimeMillis());
            obj.put("thumbnail", thumbnail != null ? thumbnail : "");
            obj.put("isTempFile", true);
            obj.put("isShared", isShared);
            return obj;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 解码并归一化图像分辨率：
     * - API 28+ 通过 ImageDecoder 自动处理 EXIF 方向与 HEIF/WebP；
     * - 过宽图片缩至 1440px，过小裁剪图放大至约 960px，确保字体像素高度处于 ML Kit 最佳识别区间。
     */
    private Bitmap decodeNormalizedBitmapForOcr(Uri uri) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            ImageDecoder.Source source = createImageDecoderSource(resolver, uri);
            return ImageDecoder.decodeBitmap(source, (decoder, info, src) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setMutableRequired(false);
                int origW = Math.max(1, info.getSize().getWidth());
                int origH = Math.max(1, info.getSize().getHeight());
                int[] target = computeTargetOcrSize(origW, origH);
                if (target[0] != origW || target[1] != origH) {
                    decoder.setTargetSize(target[0], target[1]);
                }
            });
        }

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) {
                return null;
            }
            BitmapFactory.decodeStream(is, null, bounds);
        }
        int origW = Math.max(1, bounds.outWidth);
        int origH = Math.max(1, bounds.outHeight);
        int inSampleSize = 1;
        while ((origW / (inSampleSize * 2)) >= OCR_TARGET_MAX_WIDTH) {
            inSampleSize *= 2;
        }

        BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
        decodeOpts.inSampleSize = inSampleSize;
        decodeOpts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap decoded;
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) {
                return null;
            }
            decoded = BitmapFactory.decodeStream(is, null, decodeOpts);
        }
        if (decoded == null) {
            return null;
        }
        int[] target = computeTargetOcrSize(decoded.getWidth(), decoded.getHeight());
        if (target[0] != decoded.getWidth() || target[1] != decoded.getHeight()) {
            Bitmap scaled = Bitmap.createScaledBitmap(decoded, target[0], target[1], true);
            if (scaled != decoded) {
                decoded.recycle();
            }
            return scaled;
        }
        return decoded;
    }

    private ImageDecoder.Source createImageDecoderSource(ContentResolver resolver, Uri uri) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if ("file".equalsIgnoreCase(uri.getScheme()) && uri.getPath() != null) {
                return ImageDecoder.createSource(new File(uri.getPath()));
            }
            return ImageDecoder.createSource(resolver, uri);
        }
        throw new IllegalStateException("ImageDecoder requires API 28+");
    }

    private static int[] computeTargetOcrSize(int origW, int origH) {
        int targetW = origW;
        int targetH = origH;

        if (targetW > OCR_TARGET_MAX_WIDTH) {
            float ratio = (float) OCR_TARGET_MAX_WIDTH / (float) targetW;
            targetW = OCR_TARGET_MAX_WIDTH;
            targetH = Math.max(1, Math.round(targetH * ratio));
        } else {
            // 双栏宽图（如左右对比截屏）字体像素偏小，放宽到 1440px；普通低清截屏（< 1080px）温和放大至 ~1200px（上限 2.0x）
            boolean isWideOrSplit = origH > 0 && ((float) origW / (float) origH) >= 0.72f;
            int desiredMinWidth = isWideOrSplit ? OCR_TARGET_MAX_WIDTH : OCR_TARGET_MIN_WIDTH;
            int triggerWidth = isWideOrSplit ? OCR_TARGET_MAX_WIDTH : 1080;
            if (targetW < triggerWidth) {
                float scale = Math.min(2.0f, (float) desiredMinWidth / (float) targetW);
                targetW = Math.max(1, Math.round(targetW * scale));
                targetH = Math.max(1, Math.round(targetH * scale));
            }
        }

        if (targetH > OCR_MAX_TOTAL_HEIGHT) {
            float ratio = (float) OCR_MAX_TOTAL_HEIGHT / (float) targetH;
            targetH = OCR_MAX_TOTAL_HEIGHT;
            targetW = Math.max(1, Math.round(targetW * ratio));
        }

        return new int[] { targetW, targetH };
    }

    /**
     * 对整图或真正的超长截图执行增强 OCR：
     * - 普通单屏截图（高宽比 <= 2.55 或高度 <= 2600）直接整图一次识别，杜绝切片接缝腰斩文字（如 K-3-2479）；
     * - 真正的长截图按 1600px 切片（320px 重叠），丢弃紧贴切片裁切线的残缺行，并按空间 IoU 去重。
     */
    private List<RecognizedLine> runEnhancedOcr(Bitmap fullBitmap, PpOcrEngine engine)
        throws Exception {
        int width = fullBitmap.getWidth();
        int height = fullBitmap.getHeight();

        boolean shouldTile =
            height > OCR_TILE_TRIGGER_HEIGHT &&
            ((float) height / (float) Math.max(1, width)) > OCR_TILE_TRIGGER_ASPECT;
        if (!shouldTile) {
            return recognizeBitmapSlice(fullBitmap, 0, false, false, engine);
        }

        List<RecognizedLine> collected = new ArrayList<>();
        int step = OCR_TILE_HEIGHT - OCR_TILE_OVERLAP;
        int y = 0;
        while (y < height) {
            int sliceH = Math.min(OCR_TILE_HEIGHT, height - y);
            boolean hasTopSeam = y > 0;
            boolean hasBottomSeam = (y + sliceH) < height;
            Bitmap slice = Bitmap.createBitmap(fullBitmap, 0, y, width, sliceH);
            try {
                List<RecognizedLine> sliceLines = recognizeBitmapSlice(
                    slice,
                    y,
                    hasTopSeam,
                    hasBottomSeam,
                    engine
                );
                mergeDeduplicatedLines(collected, sliceLines);
            } finally {
                if (!slice.isRecycled()) {
                    slice.recycle();
                }
            }
            if (!hasBottomSeam) {
                break;
            }
            y += step;
        }
        return collected;
    }

    private List<RecognizedLine> recognizeBitmapSlice(
        Bitmap slice,
        int yOffset,
        boolean hasTopSeam,
        boolean hasBottomSeam,
        PpOcrEngine engine
    ) throws Exception {
        Bitmap prepared = preprocessSliceForOcr(slice);
        int sliceHeight = slice.getHeight();
        try {
            List<PpOcrEngine.TextBoxResult> boxes = engine.recognize(prepared);
            List<RecognizedLine> lines = new ArrayList<>(boxes.size());
            for (PpOcrEngine.TextBoxResult box : boxes) {
                String text = box.text != null ? box.text.trim() : "";
                if (text.isEmpty()) {
                    continue;
                }
                int localTop = Math.max(0, box.top - OCR_BORDER_PADDING);
                int localBottom = Math.min(sliceHeight, Math.max(localTop + 1, box.bottom - OCR_BORDER_PADDING));
                // 丢弃紧贴切片接缝处被腰斩的残缺行（相邻切片重叠区内已有完整该行）
                if (hasTopSeam && localTop <= OCR_SEAM_EDGE_MARGIN) {
                    continue;
                }
                if (hasBottomSeam && localBottom >= sliceHeight - OCR_SEAM_EDGE_MARGIN) {
                    continue;
                }
                int left = Math.max(0, box.left - OCR_BORDER_PADDING);
                int top = localTop + yOffset;
                int right = Math.max(left + 1, box.right - OCR_BORDER_PADDING);
                int bottom = localBottom + yOffset;
                lines.add(new RecognizedLine(text, left, top, right, bottom, box.confidence));
            }
            return lines;
        } finally {
            if (prepared != null && prepared != slice && !prepared.isRecycled()) {
                prepared.recycle();
            }
        }
    }

    private static Bitmap preprocessSliceForOcr(Bitmap slice) {
        boolean isDarkMode = isMostlyDarkBitmap(slice);
        int outW = slice.getWidth() + OCR_BORDER_PADDING * 2;
        int outH = slice.getHeight() + OCR_BORDER_PADDING * 2;
        Bitmap output = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(output);
        canvas.drawColor(Color.WHITE);

        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        if (isDarkMode) {
            float c = 1.15f;
            float offset = 255f * c + (1f - c) * 127.5f;
            ColorMatrix cm = new ColorMatrix(new float[] {
                -c,  0f,  0f, 0f, offset,
                 0f, -c,  0f, 0f, offset,
                 0f,  0f, -c, 0f, offset,
                 0f,  0f,  0f, 1f, 0f
            });
            paint.setColorFilter(new ColorMatrixColorFilter(cm));
        }
        // 亮色截图保持原始抗锯齿像素，不再叠加对比度滤镜以免放大 JPEG 压缩噪点与蓝链下划线干扰
        canvas.drawBitmap(slice, OCR_BORDER_PADDING, OCR_BORDER_PADDING, paint);
        return output;
    }

    private static boolean isMostlyDarkBitmap(Bitmap bitmap) {
        int w = bitmap.getWidth();
        int h = bitmap.getHeight();
        if (w <= 0 || h <= 0) {
            return false;
        }
        int grid = 12;
        int darkCount = 0;
        int total = 0;
        double lumSum = 0;
        for (int gx = 0; gx < grid; gx++) {
            int x = Math.min(w - 1, (int) ((gx + 0.5) * w / grid));
            for (int gy = 0; gy < grid; gy++) {
                int y = Math.min(h - 1, (int) ((gy + 0.5) * h / grid));
                int px = bitmap.getPixel(x, y);
                double lum = 0.299 * Color.red(px) + 0.587 * Color.green(px) + 0.114 * Color.blue(px);
                lumSum += lum;
                if (lum < 90.0) {
                    darkCount += 1;
                }
                total += 1;
            }
        }
        if (total == 0) {
            return false;
        }
        double avgLum = lumSum / total;
        double darkRatio = (double) darkCount / (double) total;
        return avgLum < 92.0 && darkRatio >= 0.72;
    }

    private static void mergeDeduplicatedLines(
        List<RecognizedLine> target,
        List<RecognizedLine> incoming
    ) {
        for (RecognizedLine candidate : incoming) {
            int duplicateIndex = -1;
            for (int i = 0; i < target.size(); i++) {
                if (isDuplicateOverlapLine(target.get(i), candidate)) {
                    duplicateIndex = i;
                    break;
                }
            }
            if (duplicateIndex < 0) {
                target.add(candidate);
            } else {
                RecognizedLine existing = target.get(duplicateIndex);
                // 优先保留文字更完整或置信度更高的那一条
                boolean candidateBetter =
                    candidate.text.length() > existing.text.length() ||
                    (candidate.text.length() == existing.text.length() && candidate.confidence > existing.confidence);
                if (candidateBetter) {
                    target.set(duplicateIndex, candidate);
                }
            }
        }
    }

    private static boolean isDuplicateOverlapLine(RecognizedLine a, RecognizedLine b) {
        int overlapTop = Math.max(a.top, b.top);
        int overlapBottom = Math.min(a.bottom, b.bottom);
        int vOverlap = Math.max(0, overlapBottom - overlapTop);
        int minH = Math.min(a.height(), b.height());
        if (vOverlap < minH * 0.5f && Math.abs(a.centerY() - b.centerY()) > minH * 0.45f) {
            return false;
        }

        int overlapLeft = Math.max(a.left, b.left);
        int overlapRight = Math.min(a.right, b.right);
        int hOverlap = Math.max(0, overlapRight - overlapLeft);
        int minW = Math.min(a.width(), b.width());
        if (hOverlap < minW * 0.35f) {
            return false;
        }

        // 若两个框在空间上高度重合（同一物理行在不同切片中重复识别），即使有 1~2 字识别差异也视为重复行
        if (vOverlap >= minH * 0.6f && hOverlap >= minW * 0.6f) {
            return true;
        }

        String normA = compactForCompare(a.text);
        String normB = compactForCompare(b.text);
        if (normA.isEmpty() || normB.isEmpty()) {
            return true;
        }
        return normA.equals(normB) || normA.contains(normB) || normB.contains(normA);
    }

    private static String compactForCompare(String text) {
        return text.replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
    }

    /**
     * 先检测是否存在双栏并排截图（如左右对比图、平板分屏图）：
     * 若存在清晰的纵向栏沟，则先按左栏从上到下、再按右栏从上到下独立重建行顺序，避免左右两栏文字串行混拼。
     */
    private static List<RecognizedLine> orderLinesWithColumnAwareness(
        List<RecognizedLine> rawLines,
        int imgWidth,
        int imgHeight
    ) {
        if (rawLines.isEmpty()) {
            return Collections.emptyList();
        }

        if (rawLines.size() >= 8 && imgWidth > 480 && imgHeight > 0 && ((float) imgWidth / (float) imgHeight) >= 0.72f) {
            int bestSplitX = -1;
            int bestCrossing = Integer.MAX_VALUE;
            int bestBalance = Integer.MAX_VALUE;
            int margin = Math.max(8, imgWidth / 80);

            int startX = Math.round(imgWidth * 0.38f);
            int endX = Math.round(imgWidth * 0.62f);
            int step = Math.max(8, imgWidth / 48);

            for (int splitX = startX; splitX <= endX; splitX += step) {
                int leftCount = 0;
                int rightCount = 0;
                int crossingCount = 0;
                for (RecognizedLine line : rawLines) {
                    if (line.right <= splitX + margin) {
                        leftCount += 1;
                    } else if (line.left >= splitX - margin) {
                        rightCount += 1;
                    } else {
                        crossingCount += 1;
                    }
                }
                if (leftCount >= 4 && rightCount >= 4 && crossingCount <= 1) {
                    int balance = Math.abs(leftCount - rightCount);
                    if (crossingCount < bestCrossing || (crossingCount == bestCrossing && balance < bestBalance)) {
                        bestCrossing = crossingCount;
                        bestBalance = balance;
                        bestSplitX = splitX;
                    }
                }
            }

            if (bestSplitX > 0) {
                List<RecognizedLine> leftCol = new ArrayList<>();
                List<RecognizedLine> rightCol = new ArrayList<>();
                for (RecognizedLine line : rawLines) {
                    int centerX = (line.left + line.right) / 2;
                    if (centerX < bestSplitX) {
                        leftCol.add(line);
                    } else {
                        rightCol.add(line);
                    }
                }
                List<RecognizedLine> combined = new ArrayList<>(rawLines.size());
                combined.addAll(mergeVisualRowsAndOrder(leftCol, bestSplitX));
                combined.addAll(mergeVisualRowsAndOrder(rightCol, imgWidth - bestSplitX));
                return combined;
            }
        }

        return mergeVisualRowsAndOrder(rawLines, imgWidth);
    }

    /**
     * 按视觉从上到下、从左到右重建行顺序，合并处于同一水平基线且水平间距合理的碎片；
     * 若同一行左右间距过大（例如左侧驿站名与右侧「导航」按钮或分栏内容），拆分为独立行避免污染提取。
     */
    private static List<RecognizedLine> mergeVisualRowsAndOrder(
        List<RecognizedLine> rawLines,
        int columnWidth
    ) {
        if (rawLines.isEmpty()) {
            return Collections.emptyList();
        }
        List<RecognizedLine> sorted = new ArrayList<>(rawLines);
        sorted.sort(Comparator.comparingInt((RecognizedLine l) -> l.top).thenComparingInt(l -> l.left));

        List<List<RecognizedLine>> rows = new ArrayList<>();
        for (RecognizedLine line : sorted) {
            List<RecognizedLine> matchedRow = null;
            for (int i = rows.size() - 1; i >= 0; i--) {
                List<RecognizedLine> row = rows.get(i);
                RecognizedLine anchor = row.get(0);
                if (line.top > anchor.bottom + Math.max(anchor.height(), line.height())) {
                    break;
                }
                if (isSameVisualRow(anchor, line)) {
                    matchedRow = row;
                    break;
                }
            }
            if (matchedRow != null) {
                matchedRow.add(line);
            } else {
                List<RecognizedLine> newRow = new ArrayList<>();
                newRow.add(line);
                rows.add(newRow);
            }
        }

        rows.sort(Comparator.comparingDouble(row -> {
            double sum = 0;
            for (RecognizedLine l : row) {
                sum += l.centerY();
            }
            return sum / row.size();
        }));

        List<RecognizedLine> merged = new ArrayList<>(rows.size());
        for (List<RecognizedLine> row : rows) {
            row.sort(Comparator.comparingInt(l -> l.left));
            if (row.size() == 1) {
                merged.add(row.get(0));
                continue;
            }

            List<List<RecognizedLine>> horizontalClusters = new ArrayList<>();
            List<RecognizedLine> currentCluster = new ArrayList<>();
            currentCluster.add(row.get(0));
            horizontalClusters.add(currentCluster);

            for (int i = 1; i < row.size(); i++) {
                RecognizedLine prev = row.get(i - 1);
                RecognizedLine seg = row.get(i);
                int gap = seg.left - prev.right;
                int avgH = (prev.height() + seg.height()) / 2;
                int maxJoinGap = Math.max(Math.round(avgH * 3.8f), Math.round(columnWidth * 0.16f));
                if (gap > maxJoinGap) {
                    currentCluster = new ArrayList<>();
                    currentCluster.add(seg);
                    horizontalClusters.add(currentCluster);
                } else {
                    currentCluster.add(seg);
                }
            }

            for (List<RecognizedLine> cluster : horizontalClusters) {
                if (cluster.size() == 1) {
                    merged.add(cluster.get(0));
                    continue;
                }
                StringBuilder sb = new StringBuilder();
                int minLeft = Integer.MAX_VALUE;
                int minTop = Integer.MAX_VALUE;
                int maxRight = Integer.MIN_VALUE;
                int maxBottom = Integer.MIN_VALUE;
                float confSum = 0f;
                int confCount = 0;

                for (int i = 0; i < cluster.size(); i++) {
                    RecognizedLine seg = cluster.get(i);
                    if (i > 0) {
                        RecognizedLine prev = cluster.get(i - 1);
                        int gap = seg.left - prev.right;
                        int avgH = (prev.height() + seg.height()) / 2;
                        boolean tightAlnumJoin =
                            gap >= -avgH * 0.2f &&
                            gap < avgH * 0.35f &&
                            endsWithCodeChar(prev.text) &&
                            startsWithCodeChar(seg.text);
                        if (!tightAlnumJoin) {
                            sb.append(' ');
                        }
                    }
                    sb.append(seg.text);
                    minLeft = Math.min(minLeft, seg.left);
                    minTop = Math.min(minTop, seg.top);
                    maxRight = Math.max(maxRight, seg.right);
                    maxBottom = Math.max(maxBottom, seg.bottom);
                    if (seg.confidence > 0f) {
                        confSum += seg.confidence;
                        confCount += 1;
                    }
                }
                float avgConf = confCount > 0 ? (confSum / confCount) : 0f;
                merged.add(new RecognizedLine(sb.toString().trim(), minLeft, minTop, maxRight, maxBottom, avgConf));
            }
        }

        return merged;
    }

    private static boolean isSameVisualRow(RecognizedLine a, RecognizedLine b) {
        int overlapTop = Math.max(a.top, b.top);
        int overlapBottom = Math.min(a.bottom, b.bottom);
        int vOverlap = Math.max(0, overlapBottom - overlapTop);
        int minH = Math.min(a.height(), b.height());
        int maxH = Math.max(a.height(), b.height());
        return vOverlap >= minH * 0.55f && Math.abs(a.centerY() - b.centerY()) <= maxH * 0.45f;
    }

    private static boolean endsWithCodeChar(String s) {
        if (s == null || s.isEmpty()) return false;
        char ch = s.charAt(s.length() - 1);
        return Character.isLetterOrDigit(ch) || ch == '-' || ch == '－' || ch == '—';
    }

    private static boolean startsWithCodeChar(String s) {
        if (s == null || s.isEmpty()) return false;
        char ch = s.charAt(0);
        return Character.isLetterOrDigit(ch) || ch == '-' || ch == '－' || ch == '—';
    }

    private PpOcrEngine getOrCreateOcrEngine() {
        synchronized (recognizerLock) {
            if (ocrEngine == null) {
                ocrEngine = new PpOcrEngine(getContext());
            }
            return ocrEngine;
        }
    }

    private String createBase64JpegFromUri(Uri uri, int maxSizePx, int quality) {
        Bitmap bitmap = null;
        try {
            ContentResolver resolver = getContext().getContentResolver();
            bitmap = decodeScaledPreviewBitmap(resolver, uri, maxSizePx);
            if (bitmap == null) {
                return null;
            }
            ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, quality, outputStream);
            String encoded = Base64.encodeToString(outputStream.toByteArray(), Base64.NO_WRAP);
            return "data:image/jpeg;base64," + encoded;
        } catch (Exception e) {
            return null;
        } finally {
            if (bitmap != null && !bitmap.isRecycled()) {
                bitmap.recycle();
            }
        }
    }

    private Bitmap decodeScaledPreviewBitmap(ContentResolver resolver, Uri uri, int maxSidePx)
        throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            ImageDecoder.Source source = createImageDecoderSource(resolver, uri);
            return ImageDecoder.decodeBitmap(source, (decoder, info, src) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int origW = Math.max(1, info.getSize().getWidth());
                int origH = Math.max(1, info.getSize().getHeight());
                int maxDim = Math.max(origW, origH);
                if (maxDim > maxSidePx) {
                    float ratio = (float) maxSidePx / (float) maxDim;
                    decoder.setTargetSize(
                        Math.max(1, Math.round(origW * ratio)),
                        Math.max(1, Math.round(origH * ratio))
                    );
                }
            });
        }

        BitmapFactory.Options boundsOptions = new BitmapFactory.Options();
        boundsOptions.inJustDecodeBounds = true;
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) {
                return null;
            }
            BitmapFactory.decodeStream(is, null, boundsOptions);
        }

        int inSampleSize = 1;
        int halfHeight = boundsOptions.outHeight / 2;
        int halfWidth = boundsOptions.outWidth / 2;
        while ((halfHeight / inSampleSize) >= maxSidePx && (halfWidth / inSampleSize) >= maxSidePx) {
            inSampleSize *= 2;
        }

        BitmapFactory.Options decodeOptions = new BitmapFactory.Options();
        decodeOptions.inSampleSize = Math.max(1, inSampleSize);
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) {
                return null;
            }
            return BitmapFactory.decodeStream(is, null, decodeOptions);
        }
    }

    private String queryDisplayName(Uri uri) {
        try (
            Cursor cursor = getContext().getContentResolver().query(
                uri,
                new String[] { OpenableColumns.DISPLAY_NAME },
                null,
                null,
                null
            )
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name;
                    }
                }
            }
        } catch (Exception ignored) {
            // 忽略名称查询异常
        }
        String lastSegment = uri.getLastPathSegment();
        return lastSegment != null ? lastSegment : "已选图片";
    }

    private boolean deleteOwnedTempFile(Uri uri) {
        String path = uri.getPath();
        if (path == null || path.isEmpty()) {
            return false;
        }
        try {
            File target = new File(path).getCanonicalFile();
            File tempDir = getOcrTempDir().getCanonicalFile();
            if (!target.getPath().startsWith(tempDir.getPath() + File.separator)) {
                return false;
            }
            return !target.exists() || target.delete();
        } catch (IOException e) {
            return false;
        }
    }

    private void copyUriToFile(Uri sourceUri, File destFile) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        byte[] buffer = new byte[16 * 1024];
        try (
            InputStream input = resolver.openInputStream(sourceUri);
            FileOutputStream output = new FileOutputStream(destFile)
        ) {
            if (input == null) {
                throw new IOException("无法打开图片流");
            }
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            output.flush();
        }
    }

    @SuppressWarnings({"deprecation", "unchecked"})
    private static <T extends Parcelable> T getParcelableExtraCompat(
        Intent intent,
        String key,
        Class<T> clazz
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(key, clazz);
        }
        return (T) intent.getParcelableExtra(key);
    }

    @SuppressWarnings({"deprecation", "unchecked"})
    private static <T extends Parcelable> ArrayList<T> getParcelableArrayListExtraCompat(
        Intent intent,
        String key,
        Class<T> clazz
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableArrayListExtra(key, clazz);
        }
        return intent.getParcelableArrayListExtra(key);
    }

    private File getOcrTempDir() {
        return new File(getContext().getCacheDir(), OCR_TEMP_DIR_NAME);
    }

    private void cleanupStaleTempFiles() {
        File tempDir = getOcrTempDir();
        if (!tempDir.exists() || !tempDir.isDirectory()) {
            return;
        }
        File[] files = tempDir.listFiles();
        if (files == null) {
            return;
        }
        long now = System.currentTimeMillis();
        for (File file : files) {
            if (file.isFile() && (now - file.lastModified()) > TEMP_FILE_TTL_MS) {
                deleteTempFileQuietly(file);
            }
        }
    }

    private static void deleteTempFileQuietly(File file) {
        if (file != null && file.exists()) {
            file.delete();
        }
    }
}
