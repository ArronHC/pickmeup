package com.pickmeup.assistant;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Parcelable;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Size;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(
    name = "OcrReader",
    permissions = {
        @Permission(
            alias = "imagesLegacy",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
        ),
        @Permission(
            alias = "imagesApi29To32",
            strings = { Manifest.permission.READ_EXTERNAL_STORAGE }
        ),
        @Permission(
            alias = "imagesApi33",
            strings = { Manifest.permission.READ_MEDIA_IMAGES }
        ),
        @Permission(
            alias = "imagesApi34",
            strings = {
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            }
        )
    }
)
public class OcrPlugin extends Plugin {
    private static final String OCR_TEMP_DIR_NAME = "ocr_temp";
    private static final int THUMBNAIL_SIZE_PX = 240;
    private static final int THUMBNAIL_QUALITY = 72;
    private static final int DEFAULT_IMAGE_LIMIT = 48;
    private static final int MAX_IMAGE_LIMIT = 80;
    private static final long OCR_TIMEOUT_SECONDS = 30L;
    private static final long TEMP_FILE_TTL_MS = 24L * 60L * 60L * 1000L;

    private final ExecutorService workerExecutor = Executors.newSingleThreadExecutor();
    private final Object recognizerLock = new Object();
    private final Object deleteStateLock = new Object();
    private final Object shareStateLock = new Object();

    private TextRecognizer textRecognizer;
    private ActivityResultLauncher<IntentSenderRequest> deleteSenderLauncher;

    private PendingDeleteSession pendingDeleteSession;
    private final List<JSObject> pendingShareBatches = new ArrayList<>();

    private static final class PendingDeleteSession {
        final PluginCall call;
        final List<String> deletedUris = new ArrayList<>();
        final List<String> failedUris = new ArrayList<>();
        final List<Uri> requestedUris = new ArrayList<>();
        final List<Uri> api29RecoverQueue = new ArrayList<>();
        Uri currentApi29Uri;

        PendingDeleteSession(PluginCall call) {
            this.call = call;
        }
    }

    @Override
    public void load() {
        super.load();
        deleteSenderLauncher = getActivity().registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            this::handleDeleteSenderResult
        );
        cleanupStaleTempFiles();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (recognizerLock) {
            if (textRecognizer != null) {
                textRecognizer.close();
                textRecognizer = null;
            }
        }
        workerExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void checkImagePermission(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestImagePermission(PluginCall call) {
        JSObject status = buildPermissionStatus();
        if (status.optBoolean("granted", false)) {
            call.resolve(status);
            return;
        }
        requestPermissionForAlias(getImagePermissionAlias(), call, "imagePermissionCallback");
    }

    @PermissionCallback
    private void imagePermissionCallback(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void listRecentImages(PluginCall call) {
        JSObject permStatus = buildPermissionStatus();
        if (!permStatus.optBoolean("granted", false)) {
            call.reject("Image permission not granted");
            return;
        }

        int requestedLimit = call.getInt("limit", DEFAULT_IMAGE_LIMIT);
        int limit = Math.max(1, Math.min(MAX_IMAGE_LIMIT, requestedLimit));
        boolean screenshotsOnly = Boolean.TRUE.equals(call.getBoolean("screenshotsOnly", false));
        final boolean isPartial = permStatus.optBoolean("partial", false);

        workerExecutor.execute(() -> {
            try {
                List<JSObject> images = queryMediaStoreImages(limit, screenshotsOnly);
                JSObject result = new JSObject();
                result.put("images", new JSArray(images));
                result.put("partial", isPartial);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("读取相册图片失败: " + e.getMessage());
            }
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
            try {
                InputImage inputImage = InputImage.fromFilePath(getContext(), imageUri);
                TextRecognizer recognizer = getOrCreateTextRecognizer();
                Text visionText = Tasks.await(
                    recognizer.process(inputImage),
                    OCR_TIMEOUT_SECONDS,
                    TimeUnit.SECONDS
                );

                String rawText = visionText != null ? visionText.getText() : "";
                int blockCount = visionText != null ? visionText.getTextBlocks().size() : 0;

                JSObject result = new JSObject();
                result.put("text", rawText != null ? rawText : "");
                result.put("blockCount", blockCount);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("本地 OCR 识别失败: " + (e.getMessage() != null ? e.getMessage() : "未知错误"));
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
                for (Uri uri : multiple) {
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
                Uri sourceUri = sharedUris.get(i);
                JSObject item = prepareSharedImageItem(sourceUri, i);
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

    private JSObject prepareSharedImageItem(Uri sourceUri, int index) {
        try {
            File tempDir = getOcrTempDir();
            if (!tempDir.exists() && !tempDir.mkdirs()) {
                return null;
            }
            String displayName = queryDisplayName(sourceUri);
            File tempFile = new File(
                tempDir,
                "share_" + System.currentTimeMillis() + "_" + index + ".jpg"
            );
            copyUriToFile(sourceUri, tempFile);
            if (!tempFile.exists() || tempFile.length() == 0L) {
                deleteTempFileQuietly(tempFile);
                return null;
            }

            Uri tempFileUri = Uri.fromFile(tempFile);
            Uri deletableMediaUri = resolveDeletableMediaStoreUri(sourceUri);
            String thumbnail = createBase64ThumbnailFromUri(tempFileUri);

            JSObject obj = new JSObject();
            obj.put("id", "share-" + System.currentTimeMillis() + "-" + index);
            obj.put("uri", tempFileUri.toString());
            obj.put("tempUri", tempFileUri.toString());
            obj.put("deleteUri", deletableMediaUri != null ? deletableMediaUri.toString() : "");
            obj.put("canDelete", deletableMediaUri != null);
            obj.put("name", displayName);
            obj.put("dateAdded", System.currentTimeMillis());
            obj.put("thumbnail", thumbnail != null ? thumbnail : "");
            obj.put("isShared", true);
            return obj;
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void pickSystemImage(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION |
            Intent.FLAG_GRANT_WRITE_URI_PERMISSION |
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "handlePickSystemImageResult");
    }

    @ActivityCallback
    private void handlePickSystemImageResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject cancelledResult = new JSObject();
            cancelledResult.put("cancelled", true);
            call.resolve(cancelledResult);
            return;
        }

        Uri selectedUri = data.getData();
        try {
            int takeFlags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (takeFlags != 0) {
                getContext().getContentResolver().takePersistableUriPermission(selectedUri, takeFlags);
            }
        } catch (Exception ignored) {
            // 部分文档提供方不支持持久化权限，忽略即可
        }

        workerExecutor.execute(() -> {
            String displayName = queryDisplayName(selectedUri);
            String thumbnail = createBase64ThumbnailFromUri(selectedUri);
            Uri deletableUri = resolveDeletableMediaStoreUri(selectedUri);
            JSObject response = new JSObject();
            response.put("cancelled", false);
            response.put("uri", selectedUri.toString());
            response.put("deleteUri", deletableUri != null ? deletableUri.toString() : selectedUri.toString());
            response.put("name", displayName);
            response.put("isTempFile", false);
            response.put("thumbnail", thumbnail != null ? thumbnail : "");
            call.resolve(response);
        });
    }

    @PluginMethod
    public void deleteImages(PluginCall call) {
        JSArray urisArray = call.getArray("uris");
        if (urisArray == null || urisArray.length() == 0) {
            JSObject emptyResult = new JSObject();
            emptyResult.put("deletedCount", 0);
            emptyResult.put("deletedUris", new JSArray());
            emptyResult.put("failedUris", new JSArray());
            emptyResult.put("cancelled", false);
            call.resolve(emptyResult);
            return;
        }

        List<String> uriStrings = new ArrayList<>();
        for (int i = 0; i < urisArray.length(); i++) {
            String item = urisArray.optString(i, "");
            if (item != null && !item.trim().isEmpty()) {
                uriStrings.add(item.trim());
            }
        }

        if (uriStrings.isEmpty()) {
            JSObject emptyResult = new JSObject();
            emptyResult.put("deletedCount", 0);
            emptyResult.put("deletedUris", new JSArray());
            emptyResult.put("failedUris", new JSArray());
            emptyResult.put("cancelled", false);
            call.resolve(emptyResult);
            return;
        }

        synchronized (deleteStateLock) {
            if (pendingDeleteSession != null) {
                call.reject("当前已有删除请求正在进行，请稍候");
                return;
            }
        }

        PendingDeleteSession session = new PendingDeleteSession(call);
        List<Uri> mediaStorePendingUris = new ArrayList<>();
        ContentResolver resolver = getContext().getContentResolver();

        for (String rawUri : uriStrings) {
            Uri uri = Uri.parse(rawUri);
            if ("file".equalsIgnoreCase(uri.getScheme())) {
                if (deleteOwnedTempFile(uri)) {
                    session.deletedUris.add(rawUri);
                } else {
                    session.failedUris.add(rawUri);
                }
                continue;
            }

            if (DocumentsContract.isDocumentUri(getContext(), uri)) {
                try {
                    if (DocumentsContract.deleteDocument(resolver, uri)) {
                        session.deletedUris.add(rawUri);
                    } else {
                        session.failedUris.add(rawUri);
                    }
                } catch (Exception e) {
                    session.failedUris.add(rawUri);
                }
                continue;
            }

            try {
                int rows = resolver.delete(uri, null, null);
                if (rows > 0) {
                    session.deletedUris.add(rawUri);
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && isMediaStoreUri(uri)) {
                    mediaStorePendingUris.add(uri);
                } else {
                    session.failedUris.add(rawUri);
                }
            } catch (SecurityException securityException) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && isMediaStoreUri(uri)) {
                    mediaStorePendingUris.add(uri);
                } else if (
                    Build.VERSION.SDK_INT == Build.VERSION_CODES.Q &&
                    securityException instanceof RecoverableSecurityException
                ) {
                    session.api29RecoverQueue.add(uri);
                } else {
                    session.failedUris.add(rawUri);
                }
            } catch (Exception e) {
                session.failedUris.add(rawUri);
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !mediaStorePendingUris.isEmpty()) {
            try {
                PendingIntent deleteIntent = MediaStore.createDeleteRequest(resolver, mediaStorePendingUris);
                synchronized (deleteStateLock) {
                    session.requestedUris.addAll(mediaStorePendingUris);
                    pendingDeleteSession = session;
                }
                getActivity().runOnUiThread(() ->
                    deleteSenderLauncher.launch(
                        new IntentSenderRequest.Builder(deleteIntent.getIntentSender()).build()
                    )
                );
                return;
            } catch (Exception e) {
                for (Uri uri : mediaStorePendingUris) {
                    session.failedUris.add(uri.toString());
                }
            }
        }

        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q && !session.api29RecoverQueue.isEmpty()) {
            synchronized (deleteStateLock) {
                pendingDeleteSession = session;
            }
            launchNextApi29DeleteRequest(session);
            return;
        }

        resolveDeleteSession(session, false);
    }

    private void launchNextApi29DeleteRequest(PendingDeleteSession session) {
        if (Build.VERSION.SDK_INT != Build.VERSION_CODES.Q) {
            finishDeleteSession(session, false);
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        while (!session.api29RecoverQueue.isEmpty()) {
            Uri nextUri = session.api29RecoverQueue.remove(0);
            try {
                int rows = resolver.delete(nextUri, null, null);
                if (rows > 0) {
                    session.deletedUris.add(nextUri.toString());
                } else {
                    session.failedUris.add(nextUri.toString());
                }
            } catch (RecoverableSecurityException recoverable) {
                session.currentApi29Uri = nextUri;
                PendingIntent actionIntent = recoverable.getUserAction().getActionIntent();
                getActivity().runOnUiThread(() ->
                    deleteSenderLauncher.launch(
                        new IntentSenderRequest.Builder(actionIntent.getIntentSender()).build()
                    )
                );
                return;
            } catch (Exception e) {
                session.failedUris.add(nextUri.toString());
            }
        }
        finishDeleteSession(session, false);
    }

    private void handleDeleteSenderResult(ActivityResult activityResult) {
        PendingDeleteSession session;
        synchronized (deleteStateLock) {
            session = pendingDeleteSession;
        }
        if (session == null) {
            return;
        }

        boolean approved = activityResult.getResultCode() == Activity.RESULT_OK;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            for (Uri uri : session.requestedUris) {
                if (approved) {
                    session.deletedUris.add(uri.toString());
                } else {
                    session.failedUris.add(uri.toString());
                }
            }
            finishDeleteSession(session, !approved);
            return;
        }

        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q && session.currentApi29Uri != null) {
            Uri targetUri = session.currentApi29Uri;
            session.currentApi29Uri = null;
            if (approved) {
                try {
                    int rows = getContext().getContentResolver().delete(targetUri, null, null);
                    if (rows > 0) {
                        session.deletedUris.add(targetUri.toString());
                    } else {
                        session.failedUris.add(targetUri.toString());
                    }
                } catch (Exception e) {
                    session.failedUris.add(targetUri.toString());
                }
            } else {
                session.failedUris.add(targetUri.toString());
            }

            if (!session.api29RecoverQueue.isEmpty()) {
                launchNextApi29DeleteRequest(session);
            } else {
                finishDeleteSession(session, !approved && session.deletedUris.isEmpty());
            }
            return;
        }

        finishDeleteSession(session, !approved);
    }

    private void finishDeleteSession(PendingDeleteSession session, boolean cancelled) {
        synchronized (deleteStateLock) {
            if (pendingDeleteSession == session) {
                pendingDeleteSession = null;
            }
        }
        resolveDeleteSession(session, cancelled);
    }

    private void resolveDeleteSession(PendingDeleteSession session, boolean cancelled) {
        JSObject result = new JSObject();
        result.put("deletedCount", session.deletedUris.size());
        result.put("deletedUris", new JSArray(session.deletedUris));
        result.put("failedUris", new JSArray(session.failedUris));
        result.put("cancelled", cancelled);
        session.call.resolve(result);
    }

    private TextRecognizer getOrCreateTextRecognizer() {
        synchronized (recognizerLock) {
            if (textRecognizer == null) {
                textRecognizer = TextRecognition.getClient(
                    new ChineseTextRecognizerOptions.Builder().build()
                );
            }
            return textRecognizer;
        }
    }

    private JSObject buildPermissionStatus() {
        boolean granted;
        boolean partial = false;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            boolean fullGranted = isGranted(Manifest.permission.READ_MEDIA_IMAGES);
            boolean userSelected = isGranted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED);
            granted = fullGranted || userSelected;
            partial = !fullGranted && userSelected;
        } else if (Build.VERSION.SDK_INT == Build.VERSION_CODES.TIRAMISU) {
            granted = isGranted(Manifest.permission.READ_MEDIA_IMAGES);
        } else if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            granted =
                isGranted(Manifest.permission.READ_EXTERNAL_STORAGE) &&
                isGranted(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        } else {
            granted = isGranted(Manifest.permission.READ_EXTERNAL_STORAGE);
        }

        JSObject result = new JSObject();
        result.put("granted", granted);
        result.put("partial", partial);
        return result;
    }

    private boolean isGranted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission)
            == PackageManager.PERMISSION_GRANTED;
    }

    private String getImagePermissionAlias() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            return "imagesApi34";
        }
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.TIRAMISU) {
            return "imagesApi33";
        }
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            return "imagesLegacy";
        }
        return "imagesApi29To32";
    }

    private List<JSObject> queryMediaStoreImages(int limit, boolean screenshotsOnly) {
        List<JSObject> items = new ArrayList<>();
        ContentResolver resolver = getContext().getContentResolver();
        Uri collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;

        List<String> projectionList = new ArrayList<>(
            Arrays.asList(
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.DISPLAY_NAME,
                MediaStore.Images.Media.DATE_ADDED,
                MediaStore.Images.Media.BUCKET_DISPLAY_NAME,
                MediaStore.Images.Media.WIDTH,
                MediaStore.Images.Media.HEIGHT
            )
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projectionList.add(MediaStore.Images.Media.RELATIVE_PATH);
        }
        String[] projection = projectionList.toArray(new String[0]);

        String sortOrder = MediaStore.Images.Media.DATE_ADDED + " DESC";
        int maxScan = Math.max(limit * 10, 320);

        try (Cursor cursor = resolver.query(collection, projection, null, null, sortOrder)) {
            if (cursor == null || !cursor.moveToFirst()) {
                return items;
            }

            int idCol = cursor.getColumnIndex(MediaStore.Images.Media._ID);
            int nameCol = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
            int dateCol = cursor.getColumnIndex(MediaStore.Images.Media.DATE_ADDED);
            int bucketCol = cursor.getColumnIndex(MediaStore.Images.Media.BUCKET_DISPLAY_NAME);
            int widthCol = cursor.getColumnIndex(MediaStore.Images.Media.WIDTH);
            int heightCol = cursor.getColumnIndex(MediaStore.Images.Media.HEIGHT);
            int relPathCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)
                : -1;

            if (idCol < 0) {
                return items;
            }

            int scanned = 0;
            do {
                scanned += 1;
                long id = cursor.getLong(idCol);
                String name = nameCol >= 0 ? cursor.getString(nameCol) : ("image_" + id);
                String bucket = bucketCol >= 0 ? cursor.getString(bucketCol) : "";
                String relPath = relPathCol >= 0 ? cursor.getString(relPathCol) : "";
                long dateAddedSec = dateCol >= 0 ? cursor.getLong(dateCol) : 0L;
                int width = widthCol >= 0 ? cursor.getInt(widthCol) : 0;
                int height = heightCol >= 0 ? cursor.getInt(heightCol) : 0;

                boolean isScreenshot = isLikelyScreenshot(bucket, relPath, name);
                if (screenshotsOnly && !isScreenshot) {
                    continue;
                }

                Uri contentUri = ContentUris.withAppendedId(collection, id);
                String thumbnail = createBase64ThumbnailFromUri(contentUri);
                if (thumbnail == null || thumbnail.isEmpty()) {
                    continue;
                }

                JSObject obj = new JSObject();
                obj.put("id", String.valueOf(id));
                obj.put("uri", contentUri.toString());
                obj.put("name", name != null ? name : "");
                obj.put("bucket", bucket != null ? bucket : "");
                obj.put("isScreenshot", isScreenshot);
                obj.put("dateAdded", dateAddedSec * 1000L);
                obj.put("width", width);
                obj.put("height", height);
                obj.put("thumbnail", thumbnail);
                items.add(obj);

                if (items.size() >= limit) {
                    break;
                }
            } while (scanned < maxScan && cursor.moveToNext());
        }

        return items;
    }

    private static boolean isLikelyScreenshot(String bucket, String relativePath, String displayName) {
        String combined = (
            (bucket != null ? bucket : "") + " " +
            (relativePath != null ? relativePath : "") + " " +
            (displayName != null ? displayName : "")
        ).toLowerCase(Locale.ROOT);

        return combined.contains("screenshot") ||
            combined.contains("screen_shot") ||
            combined.contains("截屏") ||
            combined.contains("截图");
    }

    private String createBase64ThumbnailFromUri(Uri uri) {
        Bitmap bitmap = null;
        try {
            ContentResolver resolver = getContext().getContentResolver();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && "content".equalsIgnoreCase(uri.getScheme())) {
                try {
                    bitmap = resolver.loadThumbnail(uri, new Size(THUMBNAIL_SIZE_PX, THUMBNAIL_SIZE_PX), null);
                } catch (Exception ignored) {
                    // 某些非 MediaStore content URI 不支持 loadThumbnail，回退流式解码
                }
            }

            if (bitmap == null) {
                bitmap = decodeSampledBitmap(resolver, uri, THUMBNAIL_SIZE_PX);
            }

            if (bitmap == null) {
                return null;
            }

            ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, THUMBNAIL_QUALITY, outputStream);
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

    private static Bitmap decodeSampledBitmap(ContentResolver resolver, Uri uri, int reqSize)
        throws IOException {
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
        while ((halfHeight / inSampleSize) >= reqSize && (halfWidth / inSampleSize) >= reqSize) {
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
                new String[] { MediaStore.Images.Media.DISPLAY_NAME },
                null,
                null,
                null
            )
        ) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME);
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

    private static boolean isMediaStoreUri(Uri uri) {
        return "content".equalsIgnoreCase(uri.getScheme()) &&
            MediaStore.AUTHORITY.equalsIgnoreCase(uri.getAuthority());
    }

    private Uri resolveDeletableMediaStoreUri(Uri uri) {
        if (uri == null) {
            return null;
        }
        if (isMediaStoreUri(uri)) {
            return uri;
        }
        if (
            DocumentsContract.isDocumentUri(getContext(), uri) &&
            "com.android.providers.media.documents".equalsIgnoreCase(uri.getAuthority())
        ) {
            try {
                String docId = DocumentsContract.getDocumentId(uri);
                if (docId != null && docId.startsWith("image:")) {
                    long mediaId = Long.parseLong(docId.substring("image:".length()));
                    return ContentUris.withAppendedId(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        mediaId
                    );
                }
            } catch (Exception ignored) {
                // 非标准数字媒体 ID，回退不可直接从 MediaStore 删除
            }
        }
        return null;
    }

    private void copyUriToFile(Uri sourceUri, File destFile) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        byte[] buffer = new byte[16 * 1024];
        try (
            InputStream input = resolver.openInputStream(sourceUri);
            FileOutputStream output = new FileOutputStream(destFile)
        ) {
            if (input == null) {
                throw new IOException("无法打开分享图片流");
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
