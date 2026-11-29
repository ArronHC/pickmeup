package com.pickmeup.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import android.util.Log;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;

/**
 * 接收系统短信广播并做轻量初筛，将原始短信暂存至 SmsAutoImportStore，
 * 等前端启动后由 TS 单一识别引擎统一解析入库。
 */
public class SmsAutoImportReceiver extends BroadcastReceiver {
    private static final String TAG = "SmsAutoImportReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) {
            return;
        }

        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) {
            return;
        }

        try {
            SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (messages == null || messages.length == 0) {
                return;
            }

            StringBuilder bodyBuilder = new StringBuilder();
            String sender = "";
            long messageTimestamp = 0L;

            for (SmsMessage smsMessage : messages) {
                if (smsMessage == null) {
                    continue;
                }
                if (sender.isEmpty()) {
                    String originating = smsMessage.getOriginatingAddress();
                    if (originating != null) {
                        sender = originating;
                    }
                }
                if (messageTimestamp <= 0L) {
                    messageTimestamp = smsMessage.getTimestampMillis();
                }
                String part = smsMessage.getMessageBody();
                if (part != null) {
                    bodyBuilder.append(part);
                }
            }

            String body = bodyBuilder.toString().trim();
            if (body.isEmpty() || !SmsRecognitionUtils.isDeliveryRelated(body)) {
                return;
            }

            long sourceTimestamp = messageTimestamp > 0L ? messageTimestamp : System.currentTimeMillis();
            JSONObject smsRecord = new JSONObject();
            smsRecord.put("id", UUID.randomUUID().toString());
            smsRecord.put("address", sender);
            smsRecord.put("body", body);
            smsRecord.put("originalText", body);
            smsRecord.put("timestamp", toIsoTimestamp(sourceTimestamp));
            smsRecord.put("sourceTimestamp", sourceTimestamp);
            smsRecord.put("createdAt", System.currentTimeMillis());

            boolean added = SmsAutoImportStore.addPackage(context, smsRecord);
            if (added) {
                Log.i(TAG, "SMS queued for TS extraction from sender=" + sender);
            }
        } catch (Exception error) {
            Log.e(TAG, "Failed to process incoming SMS", error);
        }
    }

    private static String toIsoTimestamp(long timestamp) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date(timestamp));
    }
}
