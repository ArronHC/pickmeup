package com.pickmeup.assistant;

import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.Rect;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.FloatBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;

/**
 * 纯离线端侧 PP-OCRv4 (Mobile) 推理引擎（基于 Microsoft ONNX Runtime，零 OpenCV 依赖）：
 * 1. 检测阶段：ch_PP-OCRv4_det_mobile.onnx (DBNet) + 纯 Java 4-邻域连通域与矩形 Unclip 扩张；
 * 2. 识别阶段：ch_PP-OCRv4_rec_mobile.onnx (SVTR_LCNet, H=48 动态宽) + CTC Greedy Decode；
 * 3. 模型文件按需流式解压至 app cache 目录并通过本地路径 mmap 加载，避免大内存拷贝。
 */
public final class PpOcrEngine {
    private static final String ASSET_DET_MODEL = "ocr/ch_PP-OCRv4_det_mobile.onnx";
    private static final String ASSET_REC_MODEL = "ocr/ch_PP-OCRv4_rec_mobile.onnx";
    private static final String ASSET_DICT_FILE = "ocr/ppocr_keys_v1.txt";
    private static final String MODEL_CACHE_DIR = "ppocr_v4_models";

    private static final int DET_MAX_SIDE_LEN = 1280;
    private static final float DET_BINARY_THRESH = 0.30f;
    private static final float DET_BOX_SCORE_THRESH = 0.50f;
    private static final float DET_UNCLIP_RATIO = 1.65f;

    private static final int REC_IMG_HEIGHT = 48;
    private static final int REC_MIN_WIDTH = 16;
    private static final int REC_MAX_WIDTH = 2048;

    private static final float DET_MEAN_0 = 0.485f;
    private static final float DET_MEAN_1 = 0.456f;
    private static final float DET_MEAN_2 = 0.406f;
    private static final float DET_STD_0 = 0.229f;
    private static final float DET_STD_1 = 0.224f;
    private static final float DET_STD_2 = 0.225f;

    public static final class TextBoxResult {
        public final String text;
        public final int left;
        public final int top;
        public final int right;
        public final int bottom;
        public final float confidence;

        public TextBoxResult(String text, int left, int top, int right, int bottom, float confidence) {
            this.text = text;
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
            this.confidence = confidence;
        }
    }

    private final Context appContext;
    private final Object initLock = new Object();

    private OrtEnvironment ortEnv;
    private OrtSession detSession;
    private OrtSession recSession;
    private String detInputName;
    private String recInputName;
    private List<String> charDict;
    private boolean initialized = false;

    public PpOcrEngine(Context context) {
        this.appContext = context.getApplicationContext();
    }

    private void ensureInitialized() throws IOException, OrtException {
        if (initialized) {
            return;
        }
        synchronized (initLock) {
            if (initialized) {
                return;
            }
            File detFile = extractAssetToCache(ASSET_DET_MODEL, "ch_PP-OCRv4_det_mobile.onnx");
            File recFile = extractAssetToCache(ASSET_REC_MODEL, "ch_PP-OCRv4_rec_mobile.onnx");
            this.charDict = loadCharDictionary(ASSET_DICT_FILE);

            this.ortEnv = OrtEnvironment.getEnvironment();
            OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
            int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
            opts.setIntraOpNumThreads(threads);
            opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);

            try {
                this.detSession = ortEnv.createSession(detFile.getAbsolutePath(), opts);
                this.recSession = ortEnv.createSession(recFile.getAbsolutePath(), opts);
                this.detInputName = detSession.getInputNames().iterator().next();
                this.recInputName = recSession.getInputNames().iterator().next();
            } finally {
                opts.close();
            }
            this.initialized = true;
        }
    }

    public List<TextBoxResult> recognize(Bitmap bitmap) throws IOException, OrtException {
        if (bitmap == null || bitmap.isRecycled()) {
            return Collections.emptyList();
        }
        ensureInitialized();

        List<Rect> boxes = detectTextBoxes(bitmap);
        if (boxes.isEmpty()) {
            return Collections.emptyList();
        }

        List<TextBoxResult> results = new ArrayList<>(boxes.size());
        int imgW = bitmap.getWidth();
        int imgH = bitmap.getHeight();

        for (Rect box : boxes) {
            int left = Math.max(0, Math.min(box.left, imgW - 1));
            int top = Math.max(0, Math.min(box.top, imgH - 1));
            int right = Math.max(left + 1, Math.min(box.right, imgW));
            int bottom = Math.max(top + 1, Math.min(box.bottom, imgH));
            int cropW = right - left;
            int cropH = bottom - top;
            if (cropW < 4 || cropH < 4) {
                continue;
            }

            Bitmap crop = Bitmap.createBitmap(bitmap, left, top, cropW, cropH);
            try {
                RecOutput rec = recognizeCrop(crop);
                if (rec == null) {
                    continue;
                }
                String trimmed = rec.text.trim();
                if (trimmed.isEmpty()) {
                    continue;
                }
                // 过滤极低置信度的孤立噪点符号
                if (rec.confidence < 0.42f && trimmed.length() <= 2) {
                    continue;
                }
                results.add(new TextBoxResult(trimmed, left, top, right, bottom, rec.confidence));
            } finally {
                if (!crop.isRecycled()) {
                    crop.recycle();
                }
            }
        }

        return results;
    }

    private List<Rect> detectTextBoxes(Bitmap bitmap) throws OrtException {
        int origW = bitmap.getWidth();
        int origH = bitmap.getHeight();
        int maxSide = Math.max(origW, origH);

        float resizeRatio = maxSide > DET_MAX_SIDE_LEN
            ? (float) DET_MAX_SIDE_LEN / (float) maxSide
            : 1.0f;

        int resizedW = Math.max(32, Math.round((origW * resizeRatio) / 32.0f) * 32);
        int resizedH = Math.max(32, Math.round((origH * resizeRatio) / 32.0f) * 32);

        Bitmap scaled = (resizedW == origW && resizedH == origH)
            ? bitmap
            : Bitmap.createScaledBitmap(bitmap, resizedW, resizedH, true);

        try {
            int area = resizedW * resizedH;
            int[] pixels = new int[area];
            scaled.getPixels(pixels, 0, resizedW, 0, 0, resizedW, resizedH);

            float[] chw = new float[3 * area];
            int planeG = area;
            int planeR = area * 2;
            for (int i = 0; i < area; i++) {
                int px = pixels[i];
                int r = (px >> 16) & 0xFF;
                int g = (px >> 8) & 0xFF;
                int b = px & 0xFF;
                // PaddleOCR DBNet 使用 OpenCV BGR 通道顺序
                chw[i] = (b / 255.0f - DET_MEAN_0) / DET_STD_0;
                chw[planeG + i] = (g / 255.0f - DET_MEAN_1) / DET_STD_1;
                chw[planeR + i] = (r / 255.0f - DET_MEAN_2) / DET_STD_2;
            }

            long[] inputShape = new long[] { 1, 3, resizedH, resizedW };
            try (
                OnnxTensor inputTensor = OnnxTensor.createTensor(ortEnv, FloatBuffer.wrap(chw), inputShape);
                OrtSession.Result output = detSession.run(Collections.singletonMap(detInputName, inputTensor))
            ) {
                OnnxTensor outTensor = (OnnxTensor) output.get(0);
                long[] outShape = outTensor.getInfo().getShape();
                int outH = (int) outShape[2];
                int outW = (int) outShape[3];

                FloatBuffer probBuf = outTensor.getFloatBuffer();
                float[] probMap = new float[outH * outW];
                probBuf.get(probMap);

                return extractBoxesFromProbMap(probMap, outW, outH, origW, origH);
            }
        } finally {
            if (scaled != bitmap && !scaled.isRecycled()) {
                scaled.recycle();
            }
        }
    }

    /**
     * 纯 Java DBNet 概率图后处理：4-邻域连通域聚类 + 区域均分过滤 + DBNet Unclip 外扩。
     */
    private static List<Rect> extractBoxesFromProbMap(
        float[] probMap,
        int mapW,
        int mapH,
        int origW,
        int origH
    ) {
        int total = mapW * mapH;
        boolean[] visited = new boolean[total];
        int[] queue = new int[total];

        float scaleX = (float) origW / (float) mapW;
        float scaleY = (float) origH / (float) mapH;
        List<int[]> rawComponents = new ArrayList<>();

        for (int idx = 0; idx < total; idx++) {
            if (visited[idx] || probMap[idx] < DET_BINARY_THRESH) {
                continue;
            }

            int head = 0;
            int tail = 0;
            queue[tail++] = idx;
            visited[idx] = true;

            int minX = mapW;
            int minY = mapH;
            int maxX = 0;
            int maxY = 0;
            int count = 0;
            float probSum = 0f;

            while (head < tail) {
                int curr = queue[head++];
                int cy = curr / mapW;
                int cx = curr - cy * mapW;

                if (cx < minX) minX = cx;
                if (cx > maxX) maxX = cx;
                if (cy < minY) minY = cy;
                if (cy > maxY) maxY = cy;
                count += 1;
                probSum += probMap[curr];

                if (cx > 0) {
                    int n = curr - 1;
                    if (!visited[n] && probMap[n] >= DET_BINARY_THRESH) {
                        visited[n] = true;
                        queue[tail++] = n;
                    }
                }
                if (cx + 1 < mapW) {
                    int n = curr + 1;
                    if (!visited[n] && probMap[n] >= DET_BINARY_THRESH) {
                        visited[n] = true;
                        queue[tail++] = n;
                    }
                }
                if (cy > 0) {
                    int n = curr - mapW;
                    if (!visited[n] && probMap[n] >= DET_BINARY_THRESH) {
                        visited[n] = true;
                        queue[tail++] = n;
                    }
                }
                if (cy + 1 < mapH) {
                    int n = curr + mapW;
                    if (!visited[n] && probMap[n] >= DET_BINARY_THRESH) {
                        visited[n] = true;
                        queue[tail++] = n;
                    }
                }
            }

            int bw = maxX - minX + 1;
            int bh = maxY - minY + 1;
            if (count < 6 || bw < 3 || bh < 2) {
                continue;
            }

            float avgProb = probSum / count;
            if (avgProb < DET_BOX_SCORE_THRESH) {
                continue;
            }

            rawComponents.add(new int[] { minX, minY, maxX, maxY });
        }

        List<Rect> boxes = new ArrayList<>(rawComponents.size());
        for (int i = 0; i < rawComponents.size(); i++) {
            int[] comp = rawComponents.get(i);
            int minX = comp[0];
            int minY = comp[1];
            int maxX = comp[2];
            int maxY = comp[3];
            int bw = maxX - minX + 1;
            int bh = maxY - minY + 1;

            // DBNet 矩形 Unclip 距离：area * unclipRatio / perimeter
            float distance = (bw * bh * DET_UNCLIP_RATIO) / (2.0f * (bw + bh));
            float expandX = distance * 1.18f + 1.5f;
            float expandY = distance * 0.95f + 1.0f;

            float expLeft = minX - expandX;
            float expRight = maxX + 1 + expandX;

            // 防侵占同行紧邻文字框（如小字「取件码」紧贴大字「347-3-1315」，避免左框右扩蹭入大字首字符）
            for (int j = 0; j < rawComponents.size(); j++) {
                if (i == j) continue;
                int[] other = rawComponents.get(j);
                int oMinY = other[1];
                int oMaxY = other[3];
                int vOverlap = Math.min(maxY, oMaxY) - Math.max(minY, oMinY) + 1;
                if (vOverlap <= 0) continue;
                int minH = Math.min(bh, oMaxY - oMinY + 1);
                if (vOverlap < minH * 0.35f) continue;

                int oMinX = other[0];
                int oMaxX = other[2];
                if (oMinX >= maxX) {
                    float mid = (maxX + 1 + oMinX) * 0.5f;
                    if (expRight > mid) {
                        expRight = mid;
                    }
                } else if (oMaxX <= minX) {
                    float mid = (oMaxX + 1 + minX) * 0.5f;
                    if (expLeft < mid) {
                        expLeft = mid;
                    }
                }
            }

            int left = clamp((int) Math.floor(expLeft * scaleX), 0, origW - 1);
            int top = clamp((int) Math.floor((minY - expandY) * scaleY), 0, origH - 1);
            int right = clamp((int) Math.ceil(expRight * scaleX), left + 1, origW);
            int bottom = clamp((int) Math.ceil((maxY + 1 + expandY) * scaleY), top + 1, origH);

            if ((right - left) < 6 || (bottom - top) < 6) {
                continue;
            }
            boxes.add(new Rect(left, top, right, bottom));
        }

        boxes.sort(Comparator.comparingInt((Rect r) -> r.top).thenComparingInt(r -> r.left));
        return boxes;
    }

    private static final class RecOutput {
        final String text;
        final float confidence;

        RecOutput(String text, float confidence) {
            this.text = text;
            this.confidence = confidence;
        }
    }

    private RecOutput recognizeCrop(Bitmap crop) throws OrtException {
        int cropW = crop.getWidth();
        int cropH = crop.getHeight();
        float aspect = (float) cropW / (float) Math.max(1, cropH);
        int targetW = clamp((int) Math.ceil(REC_IMG_HEIGHT * aspect), REC_MIN_WIDTH, REC_MAX_WIDTH);

        Bitmap resized = (cropW == targetW && cropH == REC_IMG_HEIGHT)
            ? crop
            : Bitmap.createScaledBitmap(crop, targetW, REC_IMG_HEIGHT, true);

        try {
            int area = targetW * REC_IMG_HEIGHT;
            int[] pixels = new int[area];
            resized.getPixels(pixels, 0, targetW, 0, 0, targetW, REC_IMG_HEIGHT);

            float[] chw = new float[3 * area];
            int planeG = area;
            int planeR = area * 2;
            for (int i = 0; i < area; i++) {
                int px = pixels[i];
                int r = (px >> 16) & 0xFF;
                int g = (px >> 8) & 0xFF;
                int b = px & 0xFF;
                // PaddleOCR Rec 使用 BGR 通道，(pixel / 255.0 - 0.5) / 0.5 = pixel / 127.5 - 1.0
                chw[i] = b / 127.5f - 1.0f;
                chw[planeG + i] = g / 127.5f - 1.0f;
                chw[planeR + i] = r / 127.5f - 1.0f;
            }

            long[] inputShape = new long[] { 1, 3, REC_IMG_HEIGHT, targetW };
            try (
                OnnxTensor inputTensor = OnnxTensor.createTensor(ortEnv, FloatBuffer.wrap(chw), inputShape);
                OrtSession.Result output = recSession.run(Collections.singletonMap(recInputName, inputTensor))
            ) {
                OnnxTensor outTensor = (OnnxTensor) output.get(0);
                long[] outShape = outTensor.getInfo().getShape();
                int timeSteps = (int) outShape[1];
                int numClasses = (int) outShape[2];

                FloatBuffer buf = outTensor.getFloatBuffer();
                float[] preds = new float[timeSteps * numClasses];
                buf.get(preds);

                StringBuilder sb = new StringBuilder();
                int prevIdx = 0;
                float confSum = 0f;
                int charCount = 0;
                int dictSize = charDict.size();

                for (int t = 0; t < timeSteps; t++) {
                    int base = t * numClasses;
                    int bestIdx = 0;
                    float bestVal = preds[base];
                    for (int c = 1; c < numClasses; c++) {
                        float v = preds[base + c];
                        if (v > bestVal) {
                            bestVal = v;
                            bestIdx = c;
                        }
                    }

                    if (bestIdx != 0 && bestIdx != prevIdx) {
                        if (bestIdx < dictSize) {
                            sb.append(charDict.get(bestIdx));
                            float prob = (bestVal >= 0f && bestVal <= 1.001f) ? Math.min(1f, bestVal) : 0.85f;
                            confSum += prob;
                            charCount += 1;
                        }
                    }
                    prevIdx = bestIdx;
                }

                if (charCount == 0) {
                    return null;
                }
                return new RecOutput(sb.toString(), confSum / charCount);
            }
        } finally {
            if (resized != crop && !resized.isRecycled()) {
                resized.recycle();
            }
        }
    }

    private File extractAssetToCache(String assetPath, String fileName) throws IOException {
        File cacheDir = new File(appContext.getCacheDir(), MODEL_CACHE_DIR);
        if (!cacheDir.exists() && !cacheDir.mkdirs()) {
            throw new IOException("无法创建 OCR 模型缓存目录");
        }
        File outFile = new File(cacheDir, fileName);
        AssetManager assets = appContext.getAssets();

        long expectedLen = -1L;
        try (android.content.res.AssetFileDescriptor afd = assets.openFd(assetPath)) {
            expectedLen = afd.getLength();
        } catch (IOException ignored) {
            // 若资产被压缩无法获取长度，直接按存在性/覆盖写入
        }

        if (outFile.exists() && outFile.length() > 0L && (expectedLen < 0L || outFile.length() == expectedLen)) {
            return outFile;
        }

        File tmpFile = new File(cacheDir, fileName + ".tmp");
        byte[] buffer = new byte[64 * 1024];
        try (
            InputStream in = assets.open(assetPath);
            FileOutputStream out = new FileOutputStream(tmpFile)
        ) {
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            out.flush();
        }
        if (outFile.exists()) {
            outFile.delete();
        }
        if (!tmpFile.renameTo(outFile)) {
            throw new IOException("无法写入 OCR 模型缓存文件: " + fileName);
        }
        return outFile;
    }

    private List<String> loadCharDictionary(String assetPath) throws IOException {
        List<String> list = new ArrayList<>(6640);
        // index 0 固定为 CTC blank
        list.add("");
        try (
            InputStream in = appContext.getAssets().open(assetPath);
            BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))
        ) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (!line.isEmpty()) {
                    list.add(line);
                }
            }
        }
        // PP-OCRv4 use_space_char=true：最后一个索引对应空格字符
        list.add(" ");
        return list;
    }

    public void close() {
        synchronized (initLock) {
            if (detSession != null) {
                try {
                    detSession.close();
                } catch (Exception ignored) {
                }
                detSession = null;
            }
            if (recSession != null) {
                try {
                    recSession.close();
                } catch (Exception ignored) {
                }
                recSession = null;
            }
            initialized = false;
        }
    }

    private static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }
}
