package com.pickmeup.assistant;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private static final String UPDATES_DIR_NAME = "updates";
    private static final String DEFAULT_APK_NAME = "pickmeup-update.apk";
    private static final int CONNECT_TIMEOUT_MS = 15000;
    private static final int READ_TIMEOUT_MS = 30000;
    private static final int MAX_REDIRECTS = 6;
    private static final long PROGRESS_EMIT_INTERVAL_MS = 120L;

    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloadInProgress = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    @Override
    protected void handleOnDestroy() {
        cancelRequested.set(true);
        downloadExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getInstallPermissionStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("granted", canRequestPackageInstalls());
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject result = new JSObject();
            result.put("opened", false);
            result.put("granted", true);
            call.resolve(result);
            return;
        }

        try {
            Uri packageUri = Uri.parse("package:" + getContext().getPackageName());
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);

            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("无法打开安装未知应用权限设置: " + e.getMessage());
        }
    }

    @PluginMethod
    public void hasDownloadedApk(PluginCall call) {
        String fileName = sanitizeFileName(call.getString("fileName", DEFAULT_APK_NAME));
        long expectedSize = getPositiveLong(call, "expectedSize");
        File apkFile = new File(getUpdatesDir(), fileName);
        boolean exists = isValidApkFile(apkFile, expectedSize);

        JSObject result = new JSObject();
        result.put("exists", exists);
        result.put("fileName", fileName);
        result.put("size", apkFile.exists() ? apkFile.length() : 0L);
        call.resolve(result);
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (rawUrl == null || (!rawUrl.startsWith("https://") && !rawUrl.startsWith("http://"))) {
            call.reject("无效的下载地址");
            return;
        }

        if (!downloadInProgress.compareAndSet(false, true)) {
            call.reject("已有更新包正在下载中");
            return;
        }

        final String fileName = sanitizeFileName(call.getString("fileName", DEFAULT_APK_NAME));
        final long expectedSize = getPositiveLong(call, "expectedSize");
        final boolean autoInstall = Boolean.TRUE.equals(call.getBoolean("autoInstall", true));
        cancelRequested.set(false);

        downloadExecutor.execute(() -> {
            File updatesDir = getUpdatesDir();
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                downloadInProgress.set(false);
                call.reject("无法创建更新缓存目录");
                return;
            }

            File targetFile = new File(updatesDir, fileName);
            File tempFile = new File(updatesDir, fileName + ".tmp");

            try {
                // 若目标版本安装包已完整缓存，直接复用避免重复消耗流量
                if (!isValidApkFile(targetFile, expectedSize)) {
                    cleanupOtherFiles(updatesDir, fileName);
                    if (tempFile.exists() && !tempFile.delete()) {
                        throw new IOException("无法清理旧的临时安装包");
                    }

                    downloadFileWithRedirects(rawUrl, tempFile, expectedSize);

                    if (!isValidApkFile(tempFile, expectedSize)) {
                        throw new IOException("安装包校验失败，请重试");
                    }

                    if (targetFile.exists() && !targetFile.delete()) {
                        throw new IOException("无法覆盖旧安装包");
                    }
                    if (!tempFile.renameTo(targetFile)) {
                        throw new IOException("无法保存安装包");
                    }
                }

                if (!autoInstall) {
                    JSObject result = new JSObject();
                    result.put("status", "downloaded");
                    result.put("fileName", fileName);
                    result.put("size", targetFile.length());
                    call.resolve(result);
                    return;
                }

                JSObject installResult = triggerApkInstall(targetFile, fileName);
                call.resolve(installResult);
            } catch (DownloadCancelledException cancelled) {
                deleteQuietly(tempFile);
                JSObject result = new JSObject();
                result.put("status", "cancelled");
                result.put("fileName", fileName);
                call.resolve(result);
            } catch (Exception error) {
                deleteQuietly(tempFile);
                call.reject(error.getMessage() != null ? error.getMessage() : "下载更新失败");
            } finally {
                downloadInProgress.set(false);
            }
        });
    }

    @PluginMethod
    public void installDownloadedApk(PluginCall call) {
        String fileName = sanitizeFileName(call.getString("fileName", DEFAULT_APK_NAME));
        long expectedSize = getPositiveLong(call, "expectedSize");
        File apkFile = new File(getUpdatesDir(), fileName);

        if (!isValidApkFile(apkFile, expectedSize)) {
            call.reject("未找到有效的已下载安装包，请重新下载");
            return;
        }

        try {
            JSObject result = triggerApkInstall(apkFile, fileName);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("调起系统安装器失败: " + error.getMessage());
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        JSObject result = new JSObject();
        result.put("cancelling", downloadInProgress.get());
        call.resolve(result);
    }

    private JSObject triggerApkInstall(File apkFile, String fileName) {
        JSObject result = new JSObject();
        result.put("fileName", fileName);
        result.put("size", apkFile.length());

        if (!canRequestPackageInstalls()) {
            result.put("status", "needs_permission");
            return result;
        }

        Uri contentUri = FileProvider.getUriForFile(
            getContext(),
            getContext().getPackageName() + ".fileprovider",
            apkFile
        );

        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getContext().startActivity(installIntent);

        result.put("status", "installing");
        return result;
    }

    private boolean canRequestPackageInstalls() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return true;
        }
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private File getUpdatesDir() {
        return new File(getContext().getCacheDir(), UPDATES_DIR_NAME);
    }

    private void downloadFileWithRedirects(String initialUrl, File outputFile, long expectedSize)
        throws IOException, DownloadCancelledException {
        HttpURLConnection connection = openConnectionFollowingRedirects(initialUrl);
        try {
            long contentLength = connection.getContentLengthLong();
            long totalBytes = contentLength > 0 ? contentLength : expectedSize;

            emitProgress(0L, totalBytes, totalBytes > 0 ? 0 : -1);

            byte[] buffer = new byte[16 * 1024];
            long downloadedBytes = 0L;
            long lastEmitAt = 0L;
            int lastPercent = -1;

            try (
                InputStream input = new BufferedInputStream(connection.getInputStream());
                FileOutputStream output = new FileOutputStream(outputFile)
            ) {
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (cancelRequested.get() || Thread.currentThread().isInterrupted()) {
                        throw new DownloadCancelledException();
                    }
                    output.write(buffer, 0, read);
                    downloadedBytes += read;

                    int percent = totalBytes > 0
                        ? (int) Math.min(100L, (downloadedBytes * 100L) / totalBytes)
                        : -1;
                    long now = SystemClock.elapsedRealtime();
                    if (
                        (percent >= 0 && percent != lastPercent) ||
                        (now - lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS)
                    ) {
                        lastEmitAt = now;
                        lastPercent = percent;
                        emitProgress(downloadedBytes, totalBytes, percent);
                    }
                }
                output.flush();
            }

            if (contentLength > 0 && downloadedBytes != contentLength) {
                throw new IOException("下载不完整，请检查网络后重试");
            }

            emitProgress(downloadedBytes, totalBytes > 0 ? totalBytes : downloadedBytes, 100);
        } finally {
            connection.disconnect();
        }
    }

    private HttpURLConnection openConnectionFollowingRedirects(String initialUrl)
        throws IOException, DownloadCancelledException {
        String currentUrl = initialUrl;

        for (int redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
            if (cancelRequested.get() || Thread.currentThread().isInterrupted()) {
                throw new DownloadCancelledException();
            }

            URL url = new URL(currentUrl);
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setRequestProperty("User-Agent", "PickMeUp-Android-Updater");
            connection.setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*");

            int code = connection.getResponseCode();
            if (
                code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("下载重定向地址无效");
                }
                currentUrl = new URL(url, location).toString();
                continue;
            }

            if (code < 200 || code >= 300) {
                connection.disconnect();
                throw new IOException("下载服务器返回错误 (" + code + ")");
            }

            return connection;
        }

        throw new IOException("下载重定向次数过多");
    }

    private void emitProgress(long downloadedBytes, long totalBytes, int progress) {
        JSObject payload = new JSObject();
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("progress", progress);
        notifyListeners("downloadProgress", payload);
    }

    private boolean isValidApkFile(File file, long expectedSize) {
        if (file == null || !file.exists() || !file.isFile()) {
            return false;
        }
        long length = file.length();
        if (length <= 1024L) {
            return false;
        }
        if (expectedSize > 0L && length != expectedSize) {
            return false;
        }

        // 检查 ZIP/APK 魔数 'PK'
        byte[] header = new byte[2];
        try (FileInputStream fis = new FileInputStream(file)) {
            if (fis.read(header) != 2 || header[0] != 0x50 || header[1] != 0x4B) {
                return false;
            }
        } catch (IOException e) {
            return false;
        }

        // 若系统可解析包信息，校验包名必须与当前应用一致
        PackageManager pm = getContext().getPackageManager();
        PackageInfo info = pm.getPackageArchiveInfo(file.getAbsolutePath(), 0);
        if (info != null && info.packageName != null) {
            return getContext().getPackageName().equals(info.packageName);
        }

        return true;
    }

    private void cleanupOtherFiles(File updatesDir, String keepFileName) {
        File[] files = updatesDir.listFiles();
        if (files == null) {
            return;
        }
        for (File child : files) {
            if (child.isFile() && !child.getName().equals(keepFileName)) {
                deleteQuietly(child);
            }
        }
    }

    private static void deleteQuietly(File file) {
        if (file != null && file.exists()) {
            // 忽略删除缓存失败
            file.delete();
        }
    }

    private static String sanitizeFileName(String rawName) {
        String candidate = rawName == null ? DEFAULT_APK_NAME : rawName.trim();
        candidate = candidate.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (candidate.isEmpty() || ".".equals(candidate) || "..".equals(candidate)) {
            candidate = DEFAULT_APK_NAME;
        }
        if (!candidate.toLowerCase(Locale.US).endsWith(".apk")) {
            candidate = candidate + ".apk";
        }
        return candidate;
    }

    private static long getPositiveLong(PluginCall call, String key) {
        Double value = call.getDouble(key);
        if (value == null || value.isNaN() || value <= 0d) {
            return 0L;
        }
        return value.longValue();
    }

    private static final class DownloadCancelledException extends Exception {
        private static final long serialVersionUID = 1L;
    }
}
