import { useCallback, useEffect, useRef, useState } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import AppUpdate from '../plugins/appUpdate';
import {
  checkForUpdate,
  getSkippedVersion,
  setSkippedVersion,
  markAutoChecked,
  resolveRollbackTarget,
  getDownloadCandidates,
  getLocalVersions,
  saveCachedUpdate,
  loadCachedUpdate,
  clearCachedUpdate,
  isCachedUpdateApplicable,
  type UpdateCheckResult,
} from '../utils/update';

export type UpdatePhase = 'idle' | 'downloading' | 'installing' | 'done' | 'error';

export interface UpdateFlowState {
  phase: UpdatePhase;
  /** hot: 热更新；apk: 整包 */
  kind: 'hot' | 'apk' | null;
  percent: number;
  error: string;
}

const idleFlow: UpdateFlowState = { phase: 'idle', kind: null, percent: 0, error: '' };

/**
 * 应用内更新流程管理：
 * - check(manual)：检查更新，自动模式受"跳过版本"和 10 分钟节流约束
 * - startUpdate：执行下载 + 激活/安装，进度通过 flow 暴露
 */
export function useUpdateCheck() {
  // available: 有可更新版本并展示弹窗；closed: 无弹窗
  const [available, setAvailable] = useState<UpdateCheckResult | null>(null);
  const [flow, setFlow] = useState<UpdateFlowState>(idleFlow);
  const checkingRef = useRef(false);
  // 手动检查去重：连点"检查更新"只发一次请求
  const manualCheckingRef = useRef(false);
  // 下载/安装中不允许被后台检查结果覆盖 UI
  const flowPhaseRef = useRef<UpdatePhase>('idle');
  useEffect(() => {
    flowPhaseRef.current = flow.phase;
  }, [flow.phase]);

  /**
   * 检查更新
   * @param manual true=设置页手动检查（忽略跳过标记），返回 'latest' 表示已是最新
   */
  const check = useCallback(
    async (manual = false): Promise<'latest' | 'available' | 'unavailable' | void> => {
      // 自动检查防重入；手动检查允许打断自动检查，但不能连点重复请求
      if (manual && manualCheckingRef.current) return;
      if (!manual && checkingRef.current) return;
      checkingRef.current = true;
      if (manual) manualCheckingRef.current = true;
      try {
        // 自动检查：每次启动都检查（不再受节流限制），但跳过用户已跳过的版本
        const result = await checkForUpdate();
        if (!manual) markAutoChecked();

        if (result.type === 'none') {
          clearCachedUpdate();
          // 缓存弹窗若还开着（版本已被删除/本地已升级），且不在下载中，则关闭
          if (flowPhaseRef.current === 'idle') {
            setAvailable(null);
          }
          return 'latest';
        }
        // 自动检查：用户跳过的版本且非强制更新，不弹窗
        if (!manual && !result.mandatory && result.version === getSkippedVersion()) {
          return 'unavailable';
        }
        // 缓存结果，下次启动无需等网络即可秒弹
        saveCachedUpdate(result);
        // 正在下载/安装时不要打断当前流程
        if (flowPhaseRef.current === 'downloading' || flowPhaseRef.current === 'installing') {
          return 'available';
        }
        setFlow(idleFlow);
        // 版本相同则不重置已有弹窗（避免后台刷新打断用户操作）
        setAvailable((prev) =>
          prev && prev.type === result.type && prev.version === result.version ? prev : result,
        );
        return 'available';
      } finally {
        checkingRef.current = false;
        if (manual) manualCheckingRef.current = false;
      }
    },
    [],
  );

  const close = useCallback(() => {
    // 下载/安装流程中不允许关闭，避免流程中断
    if (flow.phase === 'downloading' || flow.phase === 'installing') return;
    setAvailable(null);
    setFlow(idleFlow);
  }, [flow.phase]);

  const skip = useCallback(() => {
    if (available && !available.mandatory) {
      setSkippedVersion(available.version);
    }
    setAvailable(null);
    setFlow(idleFlow);
  }, [available]);

  /** 执行更新：热更新下载后自动激活重载；整包下载后调起安装器 */
  const startUpdate = useCallback(async () => {
    if (!available) return;
    const result = available;
    const kind = result.type === 'hot' ? 'hot' : 'apk';
    setFlow({ phase: 'downloading', kind, percent: 0, error: '' });

    let listener: PluginListenerHandle | undefined;
    try {
      listener = await AppUpdate.addListener('downloadProgress', (p) => {
        if (p.kind === kind) {
          setFlow((prev) =>
            prev.phase === 'downloading' ? { ...prev, percent: p.percent } : prev,
          );
        }
      });

      if (kind === 'hot') {
        const hotCandidates = getDownloadCandidates(result.hotUrl!);
        await AppUpdate.downloadHotUpdate({ url: result.hotUrl!, urls: hotCandidates, version: result.version, sha256: result.sha256 });
        // 激活后原生端会让 WebView 重新加载新版本，本页面上下文随即销毁
        await AppUpdate.activateHotUpdate({ version: result.version });
        setFlow({ phase: 'done', kind, percent: 100, error: '' });
      } else {
        const apkCandidates = getDownloadCandidates(result.apkUrl!);
        await AppUpdate.downloadApk({ url: result.apkUrl!, urls: apkCandidates, version: result.version });
        setFlow({ phase: 'installing', kind, percent: 100, error: '' });
        await AppUpdate.installApk();
        setFlow({ phase: 'done', kind, percent: 100, error: '' });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : '更新失败，请重试';
      setFlow({ phase: 'error', kind, percent: 0, error: msg });
    } finally {
      listener?.remove();
    }
  }, [available]);

  /** 新版本页面加载成功后确认（失败回滚机制） */
  const markReady = useCallback(() => {
    AppUpdate.markReady().catch(() => {
      // Web 环境或插件不可用时忽略
    });
  }, []);

  /**
   * 启动秒弹：读取上次检查结果的缓存，版本仍适用就立即展示更新弹窗，
   * 不等 GitHub API（国内经常 1-3 秒）。随后的启动检查会刷新/关闭它。
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cached = loadCachedUpdate();
      if (!cached || cancelled) return;
      const local = await getLocalVersions();
      if (cancelled) return;
      if (!isCachedUpdateApplicable(cached, local)) {
        clearCachedUpdate();
        return;
      }
      if (!cached.mandatory && cached.version === getSkippedVersion()) return;
      // 已有下载/安装流程在进行时不要覆盖进度
      if (flowPhaseRef.current !== 'idle') {
        setAvailable((prev) => prev ?? cached);
        return;
      }
      setFlow(idleFlow);
      setAvailable((prev) => prev ?? cached);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * App 启动恢复未完成的下载：
   * 原生层已保留 .part 残档（cacheDir/downloads/），
   * 重新调 downloadHotUpdate / downloadApk 会带 Range 头自动续传。
   * 这里启动时先 checkForUpdate 拿最新的镜像候选 URL，再拉起续传。
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await AppUpdate.queryPendingDownload();
        if (cancelled || !info.found || !info.kind || !info.version) return;
        // 用版本号对比：当前热更新版本已经是这个 → 不用续传（可能是上次下载完激活后被回滚/重启）
        try {
          const vi = await AppUpdate.getVersionInfo();
          if (vi.hotVersion === info.version || vi.webVersion === info.version) return;
        } catch {
          // getVersionInfo 失败忽略（旧基座可能不支持）
        }
        if (cancelled) return;

        // 拿最新更新元数据，拿到正确的 URL + 镜像候选
        const latest = await checkForUpdate();
        if (cancelled) return;

        // 版本号不匹配说明：下载时是 vA，现在 GitHub 已经发布 vB
        // 这种情况别用 vB 的 URL 续 vA 的残档（文件内容不同 → 白屏）
        // 策略：让原生层自己重新下载 vB（它会删旧 .part 因为文件名不同）
        let url: string | undefined;
        let versionToDownload = info.version;
        if (info.kind === 'hot') {
          if (latest.type === 'hot' && latest.hotUrl) {
            url = latest.hotUrl;
            if (latest.version !== info.version) versionToDownload = latest.version;
          } else return; // 没有对应更新 → 跳过
        } else {
          if (latest.apkUrl) {
            url = latest.apkUrl;
            if (latest.version !== info.version) versionToDownload = latest.version;
          } else return;
        }

        // 恢复 UI 状态 + 拉起续传
        setAvailable(latest);
        setFlow({ phase: 'downloading', kind: info.kind, percent: 0, error: '' });

        let listener: PluginListenerHandle | undefined;
        try {
          listener = await AppUpdate.addListener('downloadProgress', (p) => {
            if (p.kind === info.kind) {
              setFlow((prev) =>
                prev.phase === 'downloading' ? { ...prev, percent: p.percent } : prev,
              );
            }
          });
          if (info.kind === 'hot') {
            const candidates = getDownloadCandidates(url);
            await AppUpdate.downloadHotUpdate({ url, urls: candidates, version: versionToDownload });
            await AppUpdate.activateHotUpdate({ version: versionToDownload });
          } else {
            const candidates = getDownloadCandidates(url);
            await AppUpdate.downloadApk({ url, urls: candidates, version: versionToDownload });
            await AppUpdate.installApk();
          }
        } catch (e) {
          if (!cancelled) {
            const msg = e instanceof Error ? e.message : '续传失败，请重试';
            setFlow({ phase: 'error', kind: info.kind!, percent: 0, error: msg });
          }
        } finally {
          listener?.remove();
        }
      } catch {
        // 查询/检查失败 — 静默跳过，不影响正常启动流程
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * 强制整包更新（用户选择整包更新时调用）
   * 当热更新可用但用户想整包更新时，用 APK 地址走整包更新流程
   */
  const startApkUpdate = useCallback(async () => {
    if (!available?.apkUrl) return;
    const version = available.version;
    setFlow({ phase: 'downloading', kind: 'apk', percent: 0, error: '' });
    let listener: PluginListenerHandle | undefined;
    try {
      listener = await AppUpdate.addListener('downloadProgress', (p) => {
        if (p.kind === 'apk') {
          setFlow((prev) =>
            prev.phase === 'downloading' ? { ...prev, percent: p.percent } : prev,
          );
        }
      });
      const apkCandidates = getDownloadCandidates(available.apkUrl!);
      await AppUpdate.downloadApk({ url: available.apkUrl!, urls: apkCandidates, version });
      setFlow({ phase: 'installing', kind: 'apk', percent: 100, error: '' });
      await AppUpdate.installApk();
      setFlow({ phase: 'done', kind: 'apk', percent: 100, error: '' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '整包更新失败，请重试';
      setFlow({ phase: 'error', kind: 'apk', percent: 0, error: msg });
    } finally {
      listener?.remove();
    }
  }, [available]);

  /**
   * 手动回退到指定历史版本（要求该版本在 GitHub Releases 上有 dist_v<version>.zip）
   * 复用与 startUpdate 相同的下载/激活流程：下载热更新包 -> activateHotUpdate -> WebView 自动重载
   * activateHotUpdate 会把 hot_previous 设为当前版本，4.5.0 加载失败可自动回滚到当前版本
   */
  const rollback = useCallback(async (targetVersion: string) => {
    const target = await resolveRollbackTarget(targetVersion);
    if (!target) return;
    setFlow({ phase: 'downloading', kind: 'hot', percent: 0, error: '' });
    let listener: PluginListenerHandle | undefined;
    try {
      listener = await AppUpdate.addListener('downloadProgress', (p) => {
        if (p.kind === 'hot') {
          setFlow((prev) =>
            prev.phase === 'downloading' ? { ...prev, percent: p.percent } : prev,
          );
        }
      });
      const rollbackCandidates = getDownloadCandidates(target.url);
      await AppUpdate.downloadHotUpdate({ url: target.url, urls: rollbackCandidates, version: target.version });
      await AppUpdate.activateHotUpdate({ version: target.version });
      setFlow({ phase: 'done', kind: 'hot', percent: 100, error: '' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '回退失败，请重试';
      setFlow({ phase: 'error', kind: 'hot', percent: 0, error: msg });
    } finally {
      listener?.remove();
    }
  }, []);

  return {
    available,
    flow,
    check,
    close,
    skip,
    startUpdate,
    startApkUpdate,
    markReady,
    rollback,
  };
}
