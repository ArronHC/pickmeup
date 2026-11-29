package com.pickmeup.assistant;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 原生侧轻量快递短信初筛工具：
 * 只负责识别是否为快递相关通知并过滤明显在途/话费账单短信，
 * 具体的取件码、地点、快递商解析统一交由前端 TS 引擎完成。
 */
public final class SmsRecognitionUtils {
    private static final String[] DELIVERY_KEYWORDS = {
        "取件码", "取货码", "提货码", "取件", "取货", "提货",
        "快递", "包裹", "快件", "驿站", "代收点", "快递柜", "自提柜",
        "丰巢", "菜鸟", "待取件", "已到站", "已入柜", "存入", "可凭", "到店"
    };

    private static final String[] IN_TRANSIT_KEYWORDS = {
        "即将送达", "正在派送", "快到了", "派件中", "运输中",
        "已发货", "已揽收", "揽收成功", "运单号", "快递单号",
        "物流更新", "派送中", "预计送达"
    };

    private static final String[] NON_DELIVERY_KEYWORDS = {
        "话费", "账单", "消费", "应付", "返费", "流量", "套餐",
        "中国移动", "中国联通", "中国电信", "本机账单",
        "短信发送", "发送10086", "发送10010", "发送10001"
    };

    private static final Pattern PICKUP_HINT_PATTERN = Pattern.compile(
        "取件码|取货码|提货码|可凭|凭[：:\\s]*[A-Za-z0-9\\-－]{4,16}[：:\\s]*(?:取件|取货|提货|到)"
    );

    private static final Pattern STRONG_PICKUP_LABEL_PATTERN = Pattern.compile(
        "取件码|取货码|提货码|可凭"
    );

    private SmsRecognitionUtils() {
    }

    public static boolean isDeliveryRelated(String text) {
        if (text == null || text.trim().isEmpty()) {
            return false;
        }

        String normalized = normalizeText(text);
        boolean hasDeliveryKeyword = containsAny(normalized, DELIVERY_KEYWORDS);
        boolean hasPickupHint = PICKUP_HINT_PATTERN.matcher(text).find();
        if (!hasDeliveryKeyword && !hasPickupHint) {
            return false;
        }

        boolean hasNonDeliveryKeyword = containsAny(normalized, NON_DELIVERY_KEYWORDS);
        if (hasNonDeliveryKeyword && !hasPickupHint) {
            return false;
        }

        boolean hasInTransitKeyword = containsAny(normalized, IN_TRANSIT_KEYWORDS);
        if (hasInTransitKeyword && !STRONG_PICKUP_LABEL_PATTERN.matcher(text).find()) {
            return false;
        }

        return true;
    }

    private static String normalizeText(String text) {
        return text.replaceAll("[\\s\\u3000]+", "").toLowerCase(Locale.ROOT);
    }

    private static boolean containsAny(String text, String[] keywords) {
        for (String keyword : keywords) {
            if (text.contains(keyword.toLowerCase(Locale.ROOT))) {
                return true;
            }
        }
        return false;
    }
}
