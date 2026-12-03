package io.github.trae.bookeep;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 应用内更新插件：
 * - 热更新（Web 资源包）：下载 zip -> 解压到 filesDir/hot-updates/<version> -> bridge.setServerBasePath 切换加载目录
 * - 整包更新（APK）：下载 apk -> FileProvider + ACTION_VIEW 调起系统安装器
 * - 版本状态持久化在 SharedPreferences，支持启动恢复、失败自动回滚、APK 升级后自动弃用旧热更新包
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String TAG = "AppUpdate";
    private static final String PREFS = "app_update_prefs";
    private static final String KEY_HOT_VERSION = "hot_version";
    private static final String KEY_HOT_BASE_NATIVE = "hot_base_native";
    private static final String KEY_HOT_PENDING = "hot_pending";
    private static final String KEY_HOT_PENDING_COUNT = "hot_pending_count";
    private static final String KEY_HOT_PREVIOUS = "hot_previous";
    private static final String KEY_LAST_APK = "last_apk_path";
    /** 上次启动时读到的原生 versionName：与当前不同即说明发生了整包覆盖安装 */
    private static final String KEY_LAST_NATIVE = "last_native";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private String getNativeVersion() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return info.versionName != null ? info.versionName : "0.0.0";
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    private File hotUpdatesDir() {
        return new File(getContext().getFilesDir(), "hot-updates");
    }

    private File hotVersionDir(String version) {
        return new File(hotUpdatesDir(), version);
    }

    private File downloadsDir() {
        File d = new File(getContext().getCacheDir(), "downloads");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /**
     * 应用启动时调用（MainActivity.onCreate 中 bridge 初始化后）：
     * 1. APK 整包升级后弃用旧热更新包（新 APK 内置了新 Web 资源）
     * 2. 待确认版本连续两次启动未 markReady -> 回滚到上一版本
     * 3. 恢复有效的热更新版本
     */
    public static void applyStartupHotUpdate(Bridge bridge) {
        Context context = bridge.getContext();
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        String nativeVersion;
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            nativeVersion = info.versionName;
        } catch (Exception e) {
            return;
        }

        String hotVersion = prefs.getString(KEY_HOT_VERSION, "");
        String hotBaseNative = prefs.getString(KEY_HOT_BASE_NATIVE, "");
        String pending = prefs.getString(KEY_HOT_PENDING, "");
        String previous = prefs.getString(KEY_HOT_PREVIOUS, "");
        String lastNative = prefs.getString(KEY_LAST_NATIVE, "");

        SharedPreferences.Editor editor = prefs.edit();

        // 整包 APK 升级覆盖安装后，filesDir/prefs 仍保留，但内置 Web 资源已是新版，必须弃用旧热更新包。
        // 三重判定（任一命中即弃用），避免单一字段缺失导致旧热更无法清理：
        //  a) 热更记录的基座版本非空且与当前原生版本不一致（旧基座残留；用户主动回退时 base 等于
        //     当前基座，不会误杀）
        //  b) 热更记录缺少基座版本字段（上古/异常数据；v4.4.4 起正常激活流程必写该字段）
        //  c) 上次启动记录的原生版本与当前不同（覆盖安装的铁证，不依赖热更数据完整性）
        boolean discardHot = false;
        StringBuilder discardReason = new StringBuilder();
        if (!hotVersion.isEmpty()) {
            if (!hotBaseNative.isEmpty() && !hotBaseNative.equals(nativeVersion)) {
                discardHot = true;
                discardReason.append("base ").append(hotBaseNative).append(" != ").append(nativeVersion);
            } else if (hotBaseNative.isEmpty()) {
                discardHot = true;
                discardReason.append("missing base native record for hot ").append(hotVersion);
            }
        }
        if (!lastNative.isEmpty() && !lastNative.equals(nativeVersion)) {
            discardHot = true;
            if (discardReason.length() > 0) discardReason.append("; ");
            discardReason.append("last native ").append(lastNative).append(" -> ").append(nativeVersion);
        }
        // 无论是否有热更，都刷新本次原生版本记录，供下次升级时判定
        editor.putString(KEY_LAST_NATIVE, nativeVersion);

        if (discardHot) {
            Log.i(TAG, "Discarding hot update (" + discardReason + ")");
            editor.remove(KEY_HOT_VERSION).remove(KEY_HOT_BASE_NATIVE)
                  .remove(KEY_HOT_PENDING).remove(KEY_HOT_PENDING_COUNT)
                  .remove(KEY_HOT_PREVIOUS);
            editor.apply();
            // 清理磁盘上的旧热更目录
            File root = new File(context.getFilesDir(), "hot-updates");
            if (root.exists()) deleteRecursively(root);
            return;
        }

        // 待确认版本：第二次启动仍未 markReady，说明新版本启动失败（白屏/崩溃），回滚
        if (!pending.isEmpty()) {
            int count = prefs.getInt(KEY_HOT_PENDING_COUNT, 0) + 1;
            if (count >= 2) {
                Log.w(TAG, "Hot update " + pending + " not confirmed, rolling back to "
                        + (previous.isEmpty() ? "builtin" : previous));
                hotVersion = previous;
                editor.putString(KEY_HOT_VERSION, hotVersion);
                editor.remove(KEY_HOT_PENDING);
                editor.putInt(KEY_HOT_PENDING_COUNT, 0);
                editor.apply();
            } else {
                editor.putInt(KEY_HOT_PENDING_COUNT, count);
                editor.apply();
            }
        }

        if (!hotVersion.isEmpty()) {
            File dir = new File(context.getFilesDir(), "hot-updates/" + hotVersion);
            if (new File(dir, "index.html").exists()) {
                Log.i(TAG, "Loading hot update version " + hotVersion);
                bridge.setServerBasePath(dir.getAbsolutePath());
            } else {
                Log.w(TAG, "Hot update dir invalid, fallback to builtin: " + dir);
                editor.remove(KEY_HOT_VERSION).remove(KEY_HOT_BASE_NATIVE)
                      .remove(KEY_HOT_PENDING).remove(KEY_HOT_PENDING_COUNT)
                      .remove(KEY_HOT_PREVIOUS);
                editor.apply();
            }
        }
    }

    @PluginMethod
    public void getVersionInfo(PluginCall call) {
        String nativeVersion = getNativeVersion();
        String hotVersion = prefs().getString(KEY_HOT_VERSION, "");
        JSObject ret = new JSObject();
        ret.put("nativeVersion", nativeVersion);
        ret.put("hotVersion", hotVersion);
        ret.put("webVersion", hotVersion.isEmpty() ? nativeVersion : hotVersion);
        call.resolve(ret);
    }

    /**
     * 新版本 Web 资源加载成功后由 JS 调用，清除待确认标记
     */
    @PluginMethod
    public void markReady(PluginCall call) {
        prefs().edit()
            .remove(KEY_HOT_PENDING)
            .putInt(KEY_HOT_PENDING_COUNT, 0)
            .apply();
        call.resolve();
    }

    /**
     * 下载热更新 zip 并解压到 filesDir/hot-updates/<version>/
     * 参数：url, version, sha256（可选，提供时下载后校验完整性）
     * 进度事件：downloadProgress { kind: "hot", percent, loaded, total }
     */
    @PluginMethod
    public void downloadHotUpdate(PluginCall call) {
        String version = call.getString("version");
        String expectedSha256 = call.getString("sha256");
        java.util.List<String> urls = resolveUrlCandidates(call);
        if (urls.isEmpty() || version == null) {
            call.reject("url and version required");
            return;
        }
        call.setKeepAlive(true);
        new Thread(() -> {
            String label = "dist_v" + version + ".zip";
            UpdateDownloadService.start(getContext(), label);
            File zip = new File(downloadsDir(), "dist_" + version + ".zip");
            try {
                downloadFile(urls, zip, "hot");
                // SHA-256 完整性校验：防止下载损坏或被篡改导致白屏
                if (expectedSha256 != null && !expectedSha256.isEmpty()) {
                    String actual = sha256OfFile(zip);
                    if (!actual.equalsIgnoreCase(expectedSha256)) {
                        zip.delete();
                        throw new Exception("哈希校验失败：期望 " + expectedSha256 + "，实际 " + actual);
                    }
                    Log.i(TAG, "Hot update sha256 verified: " + actual);
                }
                File target = hotVersionDir(version);
                if (target.exists()) deleteRecursively(target);
                target.mkdirs();
                unzip(zip, target);
                zip.delete();
                if (!new File(target, "index.html").exists()) {
                    throw new Exception("index.html not found after unzip");
                }
                JSObject ret = new JSObject();
                ret.put("version", version);
                ret.put("path", target.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "downloadHotUpdate failed", e);
                call.reject("热更新下载失败: " + e.getMessage());
            } finally {
                UpdateDownloadService.stop(getContext());
            }
        }).start();
    }

    /**
     * 切换到指定热更新版本（目录需已解压完成），切换后 WebView 自动重新加载
     * 参数：version
     */
    @PluginMethod
    public void activateHotUpdate(PluginCall call) {
        String version = call.getString("version");
        if (version == null) {
            call.reject("version required");
            return;
        }
        File dir = hotVersionDir(version);
        if (!new File(dir, "index.html").exists()) {
            call.reject("更新包不完整");
            return;
        }
        SharedPreferences prefs = prefs();
        String current = prefs.getString(KEY_HOT_VERSION, "");
        prefs.edit()
            .putString(KEY_HOT_PREVIOUS, current)
            .putString(KEY_HOT_VERSION, version)
            .putString(KEY_HOT_BASE_NATIVE, getNativeVersion())
            .putString(KEY_HOT_PENDING, version)
            .putInt(KEY_HOT_PENDING_COUNT, 0)
            .apply();

        getBridge().setServerBasePath(dir.getAbsolutePath());
        call.resolve();
    }

    /**
     * 下载整包 APK 到 cacheDir/downloads/
     * 参数：url, version
     * 进度事件：downloadProgress { kind: "apk", percent, loaded, total }
     */
    @PluginMethod
    public void downloadApk(PluginCall call) {
        String version = call.getString("version");
        java.util.List<String> urls = resolveUrlCandidates(call);
        if (urls.isEmpty() || version == null) {
            call.reject("url and version required");
            return;
        }
        call.setKeepAlive(true);
        new Thread(() -> {
            String label = "bookeep_v" + version + ".apk";
            UpdateDownloadService.start(getContext(), label);
            File apk = new File(downloadsDir(), "bookeep_v" + version + ".apk");
            try {
                downloadFile(urls, apk, "apk");
                prefs().edit().putString(KEY_LAST_APK, apk.getAbsolutePath()).apply();
                JSObject ret = new JSObject();
                ret.put("path", apk.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                Log.e(TAG, "downloadApk failed", e);
                call.reject("安装包下载失败: " + e.getMessage());
            } finally {
                UpdateDownloadService.stop(getContext());
            }
        }).start();
    }

    /**
     * 调起系统安装器安装已下载的 APK
     */
    @PluginMethod
    public void installApk(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getContext().getPackageName()));
                    startActivityForResult(call, intent, "onInstallPermissionResult");
                    return;
                } catch (Exception e) {
                    call.reject("无法打开安装权限设置: " + e.getMessage());
                    return;
                }
            }
        }
        doInstallApk(call);
    }

    @ActivityCallback
    public void onInstallPermissionResult(PluginCall call, ActivityResult result) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
            call.reject("未获得安装未知应用权限");
            return;
        }
        doInstallApk(call);
    }

    @ActivityCallback
    public void onInstallerResult(PluginCall call, ActivityResult result) {
        JSObject ret = new JSObject();
        ret.put("resultCode", result.getResultCode());
        call.resolve(ret);
    }

    private void doInstallApk(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            path = prefs().getString(KEY_LAST_APK, "");
        }
        File apk = new File(path);
        if (!apk.exists()) {
            call.reject("安装包不存在，请重新下载");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivityForResult(call, intent, "onInstallerResult");
        } catch (Exception e) {
            call.reject("调起安装器失败: " + e.getMessage());
        }
    }

    /**
     * 应用启动时查询是否有未完成的下载残档（.part 文件）。
     * 跨 App 崩溃/被杀恢复下载进度：JS 拿到返回值后自动 setFlow(downloading) 续传。
     * 文件名约定：dist_v<version>.zip.part → hot；bookeep_v<version>.apk.part → apk。
     */
    @PluginMethod
    public void queryPendingDownload(PluginCall call) {
        File dir = downloadsDir();
        File[] files = dir.listFiles((d, name) -> name.endsWith(".part"));
        if (files == null || files.length == 0) {
            call.resolve(new JSObject().put("found", false));
            return;
        }
        File part = files[0];
        String name = part.getName();
        String version = null;
        String kind = null;
        if (name.startsWith("dist_v") && name.endsWith(".zip.part")) {
            version = name.substring("dist_v".length(), name.length() - ".zip.part".length());
            kind = "hot";
        } else if (name.startsWith("bookeep_v") && name.endsWith(".apk.part")) {
            version = name.substring("bookeep_v".length(), name.length() - ".apk.part".length());
            kind = "apk";
        } else {
            call.resolve(new JSObject().put("found", false));
            return;
        }
        JSObject ret = new JSObject();
        ret.put("found", true);
        ret.put("kind", kind);
        ret.put("version", version);
        ret.put("loaded", part.length());
        ret.put("total", -1L); // total 未知，原生层不做网络探测（启动阶段别阻塞）
        call.resolve(ret);
    }

    /**
     * 从 APK 内置 assets(public/ocr/) 复制 OCR 识别资源到 filesDir/ocr_cache/。
     * Java 可直接访问 AssetManager，不受 WebView setServerBasePath 切换影响，
     * 因此热更新包无需携带 OCR 资源（热更新包体积从 ~27MB 降到 ~2MB）。
     * 返回 { ready: true/false }：旧基座 APK（assets 中无 ocr 目录）返回 false，JS 降级 CDN。
     */
    @PluginMethod
    public void prepareOcrAssets(PluginCall call) {
        new Thread(() -> {
            boolean ready = false;
            try {
                ready = copyOcrAssetsFromApk();
            } catch (Exception e) {
                Log.w(TAG, "prepareOcrAssets failed: " + e.getMessage());
            }
            JSObject ret = new JSObject();
            ret.put("ready", ready);
            call.resolve(ret);
        }).start();
    }

    /**
     * OCR 资源 CDN 下载（原生下载器，复用热更新的多镜像切换 + 超时 + .part 保护）。
     * JS 传入三组候选地址；缺失文件才下载，已有文件跳过。
     * langUrls/workerUrls：单个文件的镜像列表；coreUrls：各 core 文件完整 URL 的并集
     * （按末段文件名分组，同名归为一组互为镜像）。
     */
    @PluginMethod
    public void downloadOcrResources(PluginCall call) {
        new Thread(() -> {
            UpdateDownloadService.start(getContext(), "OCR 识别资源");
            try {
                File cacheDir = new File(getContext().getFilesDir(), "ocr_cache");
                File coreDir = new File(cacheDir, "core");
                coreDir.mkdirs();

                java.util.List<String> langUrls = stringList(call, "langUrls");
                java.util.List<String> workerUrls = stringList(call, "workerUrls");
                java.util.List<String> coreUrls = stringList(call, "coreUrls");

                File langFile = new File(cacheDir, "chi_sim.traineddata.gz");
                if ((!langFile.exists() || langFile.length() == 0) && !langUrls.isEmpty()) {
                    downloadFile(langUrls, langFile, "ocr");
                }
                File workerFile = new File(cacheDir, "worker.min.js");
                if ((!workerFile.exists() || workerFile.length() == 0) && !workerUrls.isEmpty()) {
                    downloadFile(workerUrls, workerFile, "ocr");
                }
                if (!coreUrls.isEmpty()) {
                    java.util.LinkedHashMap<String, java.util.List<String>> groups = new java.util.LinkedHashMap<>();
                    for (String u : coreUrls) {
                        String name = u.substring(u.lastIndexOf('/') + 1);
                        int q = name.indexOf('?');
                        if (q >= 0) name = name.substring(0, q);
                        if (name.isEmpty()) continue;
                        java.util.List<String> mirrors = groups.get(name);
                        if (mirrors == null) {
                            mirrors = new java.util.ArrayList<>();
                            groups.put(name, mirrors);
                        }
                        if (!mirrors.contains(u)) mirrors.add(u);
                    }
                    for (java.util.Map.Entry<String, java.util.List<String>> e : groups.entrySet()) {
                        File f = new File(coreDir, e.getKey());
                        if (f.exists() && f.length() > 0) continue;
                        downloadFile(e.getValue(), f, "ocr");
                    }
                }

                boolean ready = langFile.exists() && langFile.length() > 0
                        && workerFile.exists() && workerFile.length() > 0
                        && coreDir.list() != null && coreDir.list().length > 0;
                JSObject ret = new JSObject();
                ret.put("ready", ready);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("OCR 资源下载失败: " + e.getMessage());
            } finally {
                UpdateDownloadService.stop(getContext());
            }
        }).start();
    }

    private boolean copyOcrAssetsFromApk() throws Exception {
        File cacheDir = new File(getContext().getFilesDir(), "ocr_cache");
        File coreDir = new File(cacheDir, "core");
        coreDir.mkdirs();
        // 清理旧版基座遗留的错误 core 文件（v5 非 lstm 变体，v7 worker 不会请求，白占空间）
        for (String stale : new String[]{"tesseract-core.wasm.js", "tesseract-core-simd.wasm.js",
                "tesseract-core.wasm", "tesseract-core-simd.wasm"}) {
            File f = new File(coreDir, stale);
            if (f.exists()) f.delete();
        }

        String[] files = getContext().getAssets().list("public/ocr");
        if (files == null || files.length == 0) {
            Log.i(TAG, "APK assets 中无 public/ocr 目录（旧基座），OCR 资源走 CDN");
            return false;
        }
        for (String name : files) {
            // tesseract-core* 文件放 core/ 子目录，其余放 ocr_cache/ 根（与 ocrCache.ts 结构一致）
            boolean isCore = name.startsWith("tesseract-core");
            File dest = new File(isCore ? coreDir : cacheDir, name);
            if (dest.exists() && dest.length() > 0) continue;
            try (InputStream in = getContext().getAssets().open("public/ocr/" + name);
                 FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            }
            Log.i(TAG, "已复制 OCR 内置资源: " + name);
        }
        boolean ok = new File(cacheDir, "worker.min.js").exists()
                && new File(cacheDir, "chi_sim.traineddata.gz").exists()
                && coreDir.list() != null && coreDir.list().length > 0;
        Log.i(TAG, "prepareOcrAssets ready=" + ok);
        return ok;
    }

    // ---------- helpers ----------

    /** 解析 JS 传入的字符串数组参数（去重、去空） */
    private java.util.List<String> stringList(PluginCall call, String key) {
        java.util.List<String> out = new java.util.ArrayList<>();
        try {
            org.json.JSONArray arr = call.getArray(key);
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String u = arr.optString(i, null);
                    if (u != null && !u.isEmpty() && !out.contains(u)) out.add(u);
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /** 解析下载地址候选列表：优先 urls（JS 传入的镜像加速列表），url 兜底并去重 */
    private java.util.List<String> resolveUrlCandidates(PluginCall call) {
        java.util.List<String> urls = new java.util.ArrayList<>();
        try {
            org.json.JSONArray arr = call.getArray("urls");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String u = arr.optString(i, null);
                    if (u != null && !u.isEmpty() && !urls.contains(u)) urls.add(u);
                }
            }
        } catch (Exception ignored) {
        }
        String single = call.getString("url");
        if (single != null && !single.isEmpty() && !urls.contains(single)) urls.add(single);
        return urls;
    }

    /**
     * 断点无法与本地 .part 对齐（416 / 206 起始位置不符）：上层删除 .part 后整文件重下。
     */
    private static class ResumeMismatchException extends Exception {
        ResumeMismatchException(String msg) { super(msg); }
    }

    /**
     * 多源下载：依次尝试每个候选地址（国内 GitHub 加速镜像优先，直链兜底）。
     * 镜像快速失败（连接超时 20s，每个源最多 2 次）；最后一个源（通常是直链）多试 4 次。
     * 先写入 <target>.part 临时文件，成功后 rename 原子替换。
     * 断点续传：失败/中断时保留 .part（含跨 App 重启），下次带 Range 从已下载位置继续；
     * 仅当服务器无法续传（200 全量 / 416 且大小不符 / 206 起始位置不符）时删档重下。
     */
    private void downloadFile(java.util.List<String> candidates, File target, String kind) throws Exception {
        File part = new File(target.getParentFile(), target.getName() + ".part");
        Exception lastError = null;
        for (int ui = 0; ui < candidates.size(); ui++) {
            String urlStr = candidates.get(ui);
            boolean isLast = ui == candidates.size() - 1;
            int attempts = isLast ? 4 : 2;
            for (int attempt = 0; attempt < attempts; attempt++) {
                if (ui > 0 || attempt > 0) {
                    try {
                        Thread.sleep(isLast ? 1500L * (attempt + 1) : 800L);
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    }
                }
                try {
                    downloadOne(urlStr, part, kind, isLast, target.getName());
                    if (!part.exists() || part.length() == 0) {
                        throw new Exception("下载内容为空");
                    }
                    if (target.exists()) target.delete();
                    if (!part.renameTo(target)) {
                        // rename 失败（极少见）退化为复制
                        copyFile(part, target);
                        part.delete();
                    }
                    Log.i(TAG, "download success from: " + urlStr);
                    return;
                } catch (ResumeMismatchException e) {
                    // 本地残档无法续传：删档，下一次尝试整文件重下
                    lastError = e;
                    if (part.exists()) part.delete();
                    Log.w(TAG, "resume mismatch, part discarded [源 " + (ui + 1) + "/" + candidates.size()
                            + " 第 " + (attempt + 1) + " 次] " + e.getMessage());
                } catch (Exception e) {
                    lastError = e;
                    Log.w(TAG, "download failed [源 " + (ui + 1) + "/" + candidates.size()
                            + " 第 " + (attempt + 1) + " 次] " + urlStr + " -> " + e.getMessage());
                }
            }
        }
        // 全部失败：保留 .part 供下次（甚至下次启动 App 后）断点续传
        throw lastError != null ? lastError : new Exception("下载失败");
    }

    private void downloadOne(String urlStr, File partFile, String kind, boolean isDirectSource, String fileLabel) throws Exception {
        long existing = partFile.exists() ? partFile.length() : 0L;
        HttpURLConnection conn = null;
        InputStream input = null;
        OutputStream output = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            // 镜像源快速失败切换；直链给更宽松的超时
            conn.setConnectTimeout(isDirectSource ? 45000 : 20000);
            conn.setReadTimeout(180000);
            // 模拟浏览器 User-Agent，避免 GitHub / 镜像拒绝默认 Java UA
            conn.setRequestProperty("User-Agent",
                    "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
            conn.setRequestProperty("Accept-Encoding", "identity");
            // 带上本地残档偏移，服务器支持则从该位置续传
            if (existing > 0) {
                conn.setRequestProperty("Range", "bytes=" + existing + "-");
            }
            conn.connect();
            int code = conn.getResponseCode();

            long base;       // 本次流之前已有的字节数
            long total;      // 文件总大小（-1 未知）
            boolean append;
            if (code == 206) {
                String contentRange = conn.getHeaderField("Content-Range"); // 形如 bytes 100-999/1234
                long start = parseRangeStart(contentRange);
                if (contentRange != null && start >= 0 && start != existing) {
                    throw new ResumeMismatchException("206 start=" + start + " but part=" + existing);
                }
                append = true;
                base = existing;
                long rangeTotal = parseRangeTotal(contentRange);
                long clen = conn.getContentLengthLong();
                total = rangeTotal > 0 ? rangeTotal : (clen > 0 ? clen + existing : -1);
            } else if (code == 200) {
                // 服务器忽略 Range 返回全量（或本就无残档）：从头覆盖写
                append = false;
                base = 0;
                total = conn.getContentLengthLong();
            } else if (code == 416) {
                // Range 越界：残档很可能已经完整，HEAD 探测确认后直接交付
                long serverTotal = probeTotalSize(urlStr);
                if (existing > 0 && serverTotal > 0 && existing == serverTotal) {
                    Log.i(TAG, "part already complete (" + existing + " bytes), skip download");
                    return;
                }
                throw new ResumeMismatchException("HTTP 416, part=" + existing + " serverTotal=" + serverTotal);
            } else {
                throw new Exception("HTTP " + code);
            }

            input = conn.getInputStream();
            output = new FileOutputStream(partFile, append);
            long read = 0;
            long lastNotify = 0;
            byte[] buffer = new byte[8192];
            int n;
            while ((n = input.read(buffer)) != -1) {
                output.write(buffer, 0, n);
                read += n;
                long now = System.currentTimeMillis();
                if (now - lastNotify > 200) {
                    lastNotify = now;
                    notifyProgress(kind, base + read, total, fileLabel);
                }
            }
            output.flush();
            notifyProgress(kind, base + read, total > 0 ? total : base + read, fileLabel);
        } finally {
            if (output != null) try { output.close(); } catch (Exception ignored) {}
            if (input != null) try { input.close(); } catch (Exception ignored) {}
            if (conn != null) conn.disconnect();
        }
    }

    /** 解析 Content-Range 起始偏移："bytes 100-999/1234" → 100；无法解析 → -1 */
    private long parseRangeStart(String contentRange) {
        if (contentRange == null) return -1;
        try {
            String s = contentRange.trim().toLowerCase().replace("bytes", "").trim();
            int dash = s.indexOf('-');
            return dash > 0 ? Long.parseLong(s.substring(0, dash).trim()) : -1;
        } catch (Exception e) {
            return -1;
        }
    }

    /** 解析 Content-Range 总大小："bytes 100-999/1234" → 1234；"*"/未知 → -1 */
    private long parseRangeTotal(String contentRange) {
        if (contentRange == null) return -1;
        try {
            int slash = contentRange.lastIndexOf('/');
            if (slash < 0) return -1;
            String tail = contentRange.substring(slash + 1).trim();
            if (tail.equals("*")) return -1;
            return Long.parseLong(tail);
        } catch (Exception e) {
            return -1;
        }
    }

    /** HEAD 探测文件总大小（用于 416 时判断残档是否已完整）；失败返回 -1 */
    private long probeTotalSize(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(30000);
            conn.setRequestMethod("HEAD");
            conn.setRequestProperty("User-Agent",
                    "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
            conn.connect();
            if (conn.getResponseCode() == 200) return conn.getContentLengthLong();
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return -1;
    }

    private void copyFile(File src, File dest) throws Exception {
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        }
    }

    private void notifyProgress(String kind, long loaded, long total) {
        notifyProgress(kind, loaded, total, "");
    }

    private void notifyProgress(String kind, long loaded, long total, String fileLabel) {
        int percent = total > 0 ? (int) (loaded * 100 / total) : 0;
        JSObject data = new JSObject();
        data.put("kind", kind);
        data.put("loaded", loaded);
        data.put("total", total);
        data.put("percent", percent);
        data.put("file", fileLabel);
        notifyListeners("downloadProgress", data);
        // 同步刷新前台服务通知（息屏/后台时用户可见下载进度）
        UpdateDownloadService.reportProgress(percent, fileLabel);
    }

    private void unzip(File zip, File targetDir) throws Exception {
        try (ZipInputStream zis = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                // 规范化路径分隔符：部分打包工具（如旧版 Compress-Archive）会用反斜杠作为条目分隔符
                String name = entry.getName().replace('\\', '/');
                File out = new File(targetDir, name);
                // Zip Slip 防护：解压目标必须在 targetDir 内
                String canonicalTarget = targetDir.getCanonicalPath();
                String canonicalOut = out.getCanonicalPath();
                if (!canonicalOut.startsWith(canonicalTarget + File.separator)
                        && !canonicalOut.equals(canonicalTarget)) {
                    throw new Exception("非法的压缩包路径: " + entry.getName());
                }
                if (entry.isDirectory()) {
                    out.mkdirs();
                } else {
                    File parent = out.getParentFile();
                    if (parent != null) parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(out)) {
                        byte[] buffer = new byte[8192];
                        int n;
                        while ((n = zis.read(buffer)) != -1) {
                            fos.write(buffer, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private static void deleteRecursively(File f) {
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursively(c);
            }
        }
        f.delete();
    }

    /** 计算文件 SHA-256 哈希（小写十六进制），用于热更新包完整性校验 */
    private String sha256OfFile(File file) throws Exception {
        java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int n;
            while ((n = fis.read(buffer)) != -1) {
                digest.update(buffer, 0, n);
            }
        }
        byte[] hash = digest.digest();
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }
}
