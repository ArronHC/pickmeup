package com.pickmeup.assistant;

import android.Manifest;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.view.Window;

import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(
    name = "SmsReader",
    permissions = {
        @Permission(
            alias = "sms",
            strings = { Manifest.permission.READ_SMS, Manifest.permission.RECEIVE_SMS }
        )
    }
)
public class SmsReaderPlugin extends Plugin {
    private static final long MILLIS_PER_DAY = 24L * 60L * 60L * 1000L;
    private static final String[] SMS_PROJECTION = { "_id", "address", "body", "date", "read" };

    @PluginMethod
    public void checkPermission(PluginCall call) {
        boolean readGranted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.READ_SMS
        ) == PackageManager.PERMISSION_GRANTED;
        boolean receiveGranted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.RECEIVE_SMS
        ) == PackageManager.PERMISSION_GRANTED;

        JSObject result = new JSObject();
        result.put("granted", readGranted && receiveGranted);
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        boolean readGranted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.READ_SMS
        ) == PackageManager.PERMISSION_GRANTED;
        boolean receiveGranted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.RECEIVE_SMS
        ) == PackageManager.PERMISSION_GRANTED;
        if (readGranted && receiveGranted) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
        } else {
            requestPermissionForAlias("sms", call, "permissionCallback");
        }
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        boolean readGranted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.READ_SMS
        ) == PackageManager.PERMISSION_GRANTED;
        boolean receiveGranted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.RECEIVE_SMS
        ) == PackageManager.PERMISSION_GRANTED;

        JSObject result = new JSObject();
        result.put("granted", readGranted && receiveGranted);
        call.resolve(result);
    }

    @PluginMethod
    public void getDeliverySms(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("SMS permission not granted");
            return;
        }

        int limit = Math.max(1, call.getInt("limit", 50));
        long sinceTimestamp = call.getLong("sinceTimestamp", 0L);
        long sinceTime;
        if (sinceTimestamp > 0) {
            sinceTime = sinceTimestamp;
        } else {
            long sinceDays = Math.max(1, call.getInt("sinceDays", 7));
            sinceTime = System.currentTimeMillis() - (sinceDays * MILLIS_PER_DAY);
        }

        try {
            List<JSObject> messages = readSmsMessages(limit, sinceTime);
            JSObject result = new JSObject();
            result.put("messages", new JSArray(messages));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to read SMS: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getAllSms(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("SMS permission not granted");
            return;
        }

        int limit = Math.max(1, call.getInt("limit", 100));

        try {
            List<JSObject> messages = readAllSmsMessages(limit);
            JSObject result = new JSObject();
            result.put("messages", new JSArray(messages));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to read SMS: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getAutoImportedPackages(PluginCall call) {
        JSObject result = new JSObject();
        result.put("packages", SmsAutoImportStore.getPackages(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void clearAutoImportedPackages(PluginCall call) {
        JSArray idsArray = call.getArray("ids");
        List<String> ids = new ArrayList<>();
        if (idsArray != null) {
            for (int i = 0; i < idsArray.length(); i++) {
                String id = idsArray.optString(i, "");
                if (id != null && !id.isEmpty()) {
                    ids.add(id);
                }
            }
        }

        int cleared = SmsAutoImportStore.clearPackages(getContext(), ids);
        JSObject result = new JSObject();
        result.put("cleared", cleared);
        call.resolve(result);
    }

    @PluginMethod
    public void setSystemBarStyle(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        if (getActivity() == null) {
            call.resolve();
            return;
        }

        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            if (window != null) {
                int bgColor = Color.parseColor(dark ? "#090D16" : "#F4F5F7");
                window.getDecorView().setBackgroundColor(bgColor);
                WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(window, window.getDecorView());
                if (controller != null) {
                    controller.setAppearanceLightStatusBars(!dark);
                    controller.setAppearanceLightNavigationBars(!dark);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void copyText(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) {
            call.reject("Text is empty");
            return;
        }
        try {
            ClipboardManager clipboard =
                (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) {
                call.reject("Clipboard service unavailable");
                return;
            }
            ClipData clip = ClipData.newPlainText("取件码", text);
            clipboard.setPrimaryClip(clip);
            JSObject result = new JSObject();
            result.put("copied", true);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to copy: " + e.getMessage());
        }
    }

    private List<JSObject> readSmsMessages(int limit, long sinceTime) {
        List<JSObject> deliveryMessages = new ArrayList<>();
        ContentResolver contentResolver = getContext().getContentResolver();
        Uri uri = Uri.parse("content://sms/inbox");

        String selection = "date > ?";
        String[] selectionArgs = { String.valueOf(sinceTime) };
        String sortOrder = "date DESC";
        int maxScanCount = Math.max(limit * 10, 1000);

        try (Cursor cursor = contentResolver.query(uri, SMS_PROJECTION, selection, selectionArgs, sortOrder)) {
            if (cursor == null || !cursor.moveToFirst()) {
                return deliveryMessages;
            }

            int idIndex = cursor.getColumnIndex("_id");
            int addressIndex = cursor.getColumnIndex("address");
            int bodyIndex = cursor.getColumnIndex("body");
            int dateIndex = cursor.getColumnIndex("date");
            int readIndex = cursor.getColumnIndex("read");

            if (idIndex < 0 || bodyIndex < 0 || dateIndex < 0) {
                return deliveryMessages;
            }

            int scanned = 0;
            do {
                scanned += 1;
                String body = cursor.getString(bodyIndex);

                if (body != null && SmsRecognitionUtils.isDeliveryRelated(body)) {
                    JSObject message = new JSObject();
                    message.put("id", cursor.getString(idIndex));
                    message.put("address", addressIndex >= 0 ? cursor.getString(addressIndex) : "");
                    message.put("body", body);
                    message.put("date", cursor.getLong(dateIndex));
                    message.put("isRead", readIndex >= 0 && cursor.getInt(readIndex) == 1);

                    deliveryMessages.add(message);
                    if (deliveryMessages.size() >= limit) {
                        break;
                    }
                }
            } while (scanned < maxScanCount && cursor.moveToNext());
        }

        return deliveryMessages;
    }

    private List<JSObject> readAllSmsMessages(int limit) {
        List<JSObject> messages = new ArrayList<>();
        ContentResolver contentResolver = getContext().getContentResolver();
        Uri uri = Uri.parse("content://sms/inbox");

        String sortOrder = "date DESC";

        try (Cursor cursor = contentResolver.query(uri, SMS_PROJECTION, null, null, sortOrder)) {
            if (cursor == null || !cursor.moveToFirst()) {
                return messages;
            }

            int idIndex = cursor.getColumnIndex("_id");
            int addressIndex = cursor.getColumnIndex("address");
            int bodyIndex = cursor.getColumnIndex("body");
            int dateIndex = cursor.getColumnIndex("date");
            int readIndex = cursor.getColumnIndex("read");

            if (idIndex < 0 || bodyIndex < 0 || dateIndex < 0) {
                return messages;
            }

            do {
                JSObject message = new JSObject();
                message.put("id", cursor.getString(idIndex));
                message.put("address", addressIndex >= 0 ? cursor.getString(addressIndex) : "");
                message.put("body", cursor.getString(bodyIndex));
                message.put("date", cursor.getLong(dateIndex));
                message.put("isRead", readIndex >= 0 && cursor.getInt(readIndex) == 1);

                messages.add(message);
            } while (messages.size() < limit && cursor.moveToNext());
        }

        return messages;
    }
}
