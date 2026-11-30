# 取件助手 (PickMeUp) 项目开发指南

## 项目概述

取件助手是一款面向中文快递场景的本地化取件码管理应用，支持粘贴短信、手动录入以及 Android 原生短信读取与后台自动入库。

- **应用名称**: 取件助手 (PickMeUp)
- **应用 ID**: `com.pickmeup.assistant`
- **版本**: `1.9.0`
- **语言**: 简体中文

## 技术栈

| 类别 | 技术 |
|------|------|
| 前端框架 | React 19 + TypeScript |
| 构建工具 | Vite 6 |
| 样式方案 | Tailwind CSS v3 + PostCSS（本地离线打包） |
| 原生容器 | Capacitor 8（Android） |
| 测试框架 | Vitest |

## 项目结构

```text
pickmeup/
├── android/                         # Capacitor Android 原生工程
│   └── app/src/main/java/com/pickmeup/assistant/
│       ├── MainActivity.java        # Capacitor 入口，注册 SmsReaderPlugin
│       ├── SmsAutoImportReceiver.java # 短信广播接收：轻量初筛并暂存原始短信
│       ├── SmsAutoImportStore.java  # 原始待导入短信本地队列（SharedPreferences）
│       ├── SmsReaderPlugin.java     # 读取短信 & 队列桥接插件
│       └── SmsRecognitionUtils.java # 原生侧轻量快递关键词初筛
├── components/                      # UI 组件与弹窗
│   ├── AddPackageModal.tsx          # 新增取件弹窗（粘贴识别 / 手动填写）
│   ├── ConfirmDialog.tsx            # 确认对话框
│   ├── CourierBadge.tsx             # 快递品牌图标与彩色首字兜底徽章
│   ├── EditPackageModal.tsx         # 编辑包裹信息弹窗
│   ├── Onboarding.tsx               # 首次使用引导页
│   ├── PackageCard.tsx              # 包裹卡片（支持复制、原短信展开、编辑）
│   ├── PackageListToolbar.tsx       # 搜索、快递筛选、排序与批量工具栏
│   ├── PickupHeatmap.tsx            # 近 16 周取件频次热力图弹窗
│   └── SmsImportModal.tsx           # Android 短信列表单条/批量导入弹窗
├── hooks/                           # 状态与副作用封装
│   ├── usePackages.ts               # 包裹列表、批量合并事务、撤销栈与防抖落盘
│   ├── useSmsAutoSync.ts            # Android 短信自动同步与安全增量游标
│   └── useTheme.ts                  # 明暗主题切换与持久化
├── services/                        # 纯逻辑服务层
│   ├── courierIcons.ts              # 快递品牌图标与配色元数据、品牌识别
│   ├── courierTemplates.ts          # 快递公司模板库
│   ├── extractionService.ts         # 统一本地信息提取入口（支持多码拆分与 senderHint）
│   ├── packageLifecycle.ts          # 生命周期状态流转、过期清理与批量去重合并
│   ├── pickupTextRules.ts           # 取件码规则引擎（支持明确标签纯数字码与多码提取）
│   ├── smsService.ts                # Capacitor SmsReader 插件封装
│   ├── storageService.ts            # localStorage 持久化与防抖/flush
│   └── templateEngine.ts            # 模板匹配引擎
├── tests/                           # Vitest 单元测试
├── App.tsx                          # 主应用界面组装与 Android 返回键处理
├── index.html                       # 入口 HTML（无外部 CDN）
├── index.css                        # Tailwind 指令与轻量 GPU 过渡动画
├── tailwind.config.js               # Tailwind CSS 配置
└── types.ts                         # TypeScript 类型定义
```

## 架构设计

1. **单一可信识别源**：Android 原生侧 `SmsAutoImportReceiver` 仅负责短信初筛并暂存原始文本与发件人，所有取件码、地点、快递品牌提取统一收口到前端 `extractionService.ts`。
2. **多取件码与显式数字码**：支持单条短信提取多个取件码；在「取件码 / 取货码 / 提货码 / 可凭」明确标签后支持 4-8 位纯数字取件码，同时拦截快递尾号、运营商号码及「即将送达 / 运单号」等在途短信。
3. **批量事务与复用码去重**：`mergeIncomingPackages` 在一次事务中合并整批导入结果并回填缺失字段；`deleted`/`picked` 保留期为 3 天，旧短信重扫不复活，但终端状态之后收到的不同复用码新短信可正常入库。
4. **高性能 WebView UI**：全部样式本地打包，移除列表/弹窗上的 `backdrop-filter` 与高开销列表动画，采用纯 CSS GPU 过渡，保证 Android WebView 流畅滚动。

## 常用开发命令

```bash
npm install          # 安装依赖
npm run dev          # 启动开发服务器（端口 3000）
npm run typecheck    # TypeScript 类型检查
npm run test         # 运行 Vitest 单元测试
npm run build        # 构建生产版本（输出到 dist/）
npx cap sync android # 同步 Web 构建产物至 Android 工程
```
